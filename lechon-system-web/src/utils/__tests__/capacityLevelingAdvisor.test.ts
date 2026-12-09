import assert from "node:assert/strict";
import { test } from "node:test";
import {
  peakPitsInWindow,
  suggestCapacityLeveling,
  type LevelingMember,
  type LevelingPit,
  type LevelingTimeline,
} from "../capacityLevelingAdvisor";

const minute = 60_000;
const at = (hh: number, mm = 0) => Date.UTC(2026, 11, 31, hh, mm);
const inspection = { start: at(14), end: at(15) };
const covered = new Set(Array.from({ length: 24 }, (_, index) => at(index)));

function member(priority: number, size: string, baseSalang: number, cookMinutes: number, approvedEarly = false): LevelingMember {
  return {
    rowKey: `roast-${priority}`, priority, size, baseSalang, cookDuration: cookMinutes * minute,
    departure: baseSalang + (cookMinutes + 30) * minute, scheduleDate: "2026-12-31", approvedEarly,
  };
}

function roast(priority: number, start: number, end: number, size = "L", approvedEarly = false): LevelingPit {
  return { kind: /belly/i.test(size) ? "belly" : "whole", start, end,
    members: [member(priority, size, start, (end - start) / minute, approvedEarly)] };
}

function timeline(pits: readonly LevelingPit[], totalPits: number, options: Partial<LevelingTimeline["branch"]> = {}): LevelingTimeline {
  return {
    pits,
    branch: { totalPits, earliestSalangTime: "03:00", maxSqueezeBelliesPerPit: 4,
      allowBellyPiggybackOnSmallMedium: false, ...options },
    verifiedHours: covered,
  };
}

test("ranks a real piggyback reduction before a safe -15m pull", () => {
  const source = timeline([
    roast(1, at(11, 15), at(14, 15)),
    roast(2, at(12, 30), at(15, 30), "M"),
    roast(3, at(12, 30), at(15, 30)),
    roast(4, at(12, 50), at(14, 50), "Belly 3kg"),
  ], 3, { allowBellyPiggybackOnSmallMedium: true });
  const snapshot = JSON.stringify(source.pits);
  const moves = suggestCapacityLeveling(source, inspection, false);
  assert.deepEqual(moves.map((move) => move.kind), ["piggyback", "earlyPull"]);
  assert.deepEqual(moves[0], {
    kind: "piggyback", target: { rowKeys: ["roast-4"], priorities: [4] }, projectedPeak: 3,
    start: at(12, 30), end: at(15, 30), belly: 4, host: 2, hostSize: "M",
  });
  assert.equal(JSON.stringify(source.pits), snapshot);
});

test("detaches a long-cooking belly only when the remaining pole actually clears earlier", () => {
  const pole: LevelingPit = {
    kind: "bellyPole", poleLabel: "POLE A", start: at(12), end: at(14, 15),
    members: [member(1, "Belly 3kg", at(12), 120), member(2, "Belly 5kg", at(12, 20), 135)],
  };
  const source = timeline([pole, roast(3, at(12), at(15), "M"), roast(4, at(12), at(15))],
    2, { allowBellyPiggybackOnSmallMedium: true });
  const move = suggestCapacityLeveling(source, inspection, false)[0];
  assert.equal(move?.kind, "piggyback");
  assert.deepEqual(move?.target.priorities, [2]);
  assert.equal(move?.projectedPeak, 2);
});

test("blocks a detach-and-pair that would move the host into an already-full earlier interval", () => {
  const sourcePole: LevelingPit = {
    kind: "bellyPole", start: at(12), end: at(14, 15),
    members: [member(1, "Belly 3kg", at(12), 120), member(2, "Belly 5kg", at(12), 135)],
  };
  const source = timeline([
    sourcePole,
    roast(3, at(12, 20), at(15, 20), "M"),
    roast(4, at(11), at(14, 30)),
  ], 2, { allowBellyPiggybackOnSmallMedium: true });
  const moves = suggestCapacityLeveling(source, inspection, true);
  assert.ok(moves.every((move) => move.kind !== "piggyback"));
});

test("does not leave an already-shared host available for another belly", () => {
  const existingPole: LevelingPit = {
    kind: "wholePole", start: at(12), end: at(15),
    members: [member(1, "M", at(12), 180), member(2, "Belly 3kg", at(12, 10), 120)],
  };
  const source = timeline([existingPole, roast(3, at(12, 15), at(14, 15), "Belly 3kg")],
    1, { allowBellyPiggybackOnSmallMedium: true });
  assert.ok(suggestCapacityLeveling(source, inspection, true).every((move) => move.kind !== "piggyback"));
});

test("offers a fourth belly only to the Owner and respects the branch squeeze limit and 30m spread", () => {
  const pole: LevelingPit = {
    kind: "bellyPole", poleLabel: "POLE B", start: at(12), end: at(14, 15),
    members: [member(1, "Belly 5kg", at(12), 135), member(2, "Belly 3kg", at(12, 10), 120),
      member(3, "Belly 3kg", at(12, 11), 120)],
  };
  const fourth = roast(4, at(12, 15), at(14, 15), "Belly 3kg");
  const owner = suggestCapacityLeveling(timeline([pole, fourth], 1), inspection, true);
  assert.equal(owner[0]?.kind, "squeeze");
  assert.equal(owner[0]?.projectedPeak, 1);
  assert.deepEqual(owner[0]?.target.priorities, [4]);
  assert.ok(suggestCapacityLeveling(timeline([pole, fourth], 1), inspection, false).every((move) => move.kind !== "squeeze"));
  assert.ok(suggestCapacityLeveling(timeline([pole, fourth], 1, { maxSqueezeBelliesPerPit: 3 }), inspection, true)
    .every((move) => move.kind !== "squeeze"));
  const wide = roast(4, at(12, 31), at(14, 31), "Belly 3kg");
  assert.ok(suggestCapacityLeveling(timeline([pole, wide], 1), inspection, true).every((move) => move.kind !== "squeeze"));
});

test("tries -15m first and only reaches -30m if -15m cannot reduce the peak", () => {
  const next = roast(2, at(14), at(17));
  for (const [finish, expected] of [[15, -15], [25, -30], [31, undefined]] as const) {
    const original = roast(1, at(11, finish), at(14, finish));
    const [move] = suggestCapacityLeveling(timeline([original, next], 1), inspection, true);
    assert.equal(move?.kind === "earlyPull" ? move.shiftMinutes : undefined, expected);
    if (move && expected !== undefined) {
      assert.equal(move.start, original.start + expected * minute);
      assert.equal(move.end, original.end + expected * minute);
      assert.equal(move.projectedPeak, 1);
    }
  }
});

test("moves an entire existing pole by one shift and keeps its priorities together", () => {
  for (const kind of ["wholePole", "bellyPole"] as const) {
    const source: LevelingPit = {
      kind, poleLabel: "POLE E", start: at(12), end: at(14, 15),
      members: [member(3, kind === "wholePole" ? "M" : "Belly 5kg", at(12), 135),
        member(4, "Belly 3kg", at(12, 10), 120)],
    };
    const [move] = suggestCapacityLeveling(timeline([source, roast(5, at(14), at(17))], 1), inspection, true);
    assert.equal(move?.kind, "earlyPull");
    assert.deepEqual(move?.target, { rowKeys: ["roast-3", "roast-4"], priorities: [3, 4] });
    assert.equal(move.start, at(11, 45));
    assert.equal(move.end, at(14));
  }
});

test("enforces the 3 AM floor and allows an already approved early start", () => {
  const morning = { start: at(6), end: at(7) };
  const following = roast(2, at(6), at(9));
  const approvedAboveFloor = roast(1, at(3, 10), at(6, 10), "L", true);
  assert.deepEqual(suggestCapacityLeveling(timeline([approvedAboveFloor, following], 1), morning, true), []);

  const unapproved = roast(1, at(2, 50), at(6, 10));
  assert.deepEqual(suggestCapacityLeveling(timeline([unapproved, following], 1), morning, true), []);
  const approved = roast(1, at(2, 50), at(6, 10), "L", true);
  const [move] = suggestCapacityLeveling(timeline([approved, following], 1), morning, true);
  assert.equal(move?.kind, "earlyPull");
  assert.equal(move?.start, at(2, 35));
});

test("rejects a pull that creates a new overcap or raises an already-overcapped earlier hour", () => {
  const earlier = roast(1, at(8), at(11, 15));
  const later = [roast(3, at(11, 15), at(14, 15)), roast(4, at(14), at(17))];
  assert.deepEqual(suggestCapacityLeveling(timeline([earlier, ...later], 1), inspection, true), []);
  assert.deepEqual(suggestCapacityLeveling(
    timeline([earlier, roast(2, at(8), at(11, 15)), ...later], 1), inspection, true,
  ), []);
});

test("enforces half-open CookFinish boundaries and protects the other half of the hour", () => {
  const early = roast(1, at(11, 45), at(14, 45));
  const late = roast(2, at(14, 30), at(17, 30));
  const half = { start: at(14, 30), end: at(15) };
  assert.equal(peakPitsInWindow([early, late], half), 2);
  const [move] = suggestCapacityLeveling(timeline([early, late], 1), half, true);
  assert.equal(move?.end, late.start);
  assert.equal(move?.projectedPeak, 1);
  assert.deepEqual(suggestCapacityLeveling(timeline([early, late], 2), half, true), []);
});

test("does not offer a positive shift or a pull into an unverified hour", () => {
  const source = timeline([roast(1, at(11), at(14, 15)), roast(2, at(14), at(17))], 1);
  assert.ok(suggestCapacityLeveling(source, inspection, true).every((move) =>
    move.kind !== "earlyPull" || move.shiftMinutes === -15 || move.shiftMinutes === -30));
  assert.deepEqual(suggestCapacityLeveling({ ...source, verifiedHours: new Set([at(14)]) }, inspection, true), []);
});

test("limits the list to four independent moves and reports a two-pit peak as a partial reduction", () => {
  const loads = [
    ...Array.from({ length: 6 }, (_, index) => roast(index + 1, at(11, 15), at(14, 15))),
    roast(7, at(14), at(17)),
  ];
  const moves = suggestCapacityLeveling(timeline(loads, 5), inspection, true);
  assert.equal(moves.length, 4);
  assert.ok(moves.every((move) => move.projectedPeak === 6));
  assert.deepEqual(moves.map((move) => move.target.priorities[0]), [1, 2, 3, 4]);
});
