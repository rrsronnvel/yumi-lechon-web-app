import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { LiveFloorStage } from "../../hooks/useLiveFloor";
import { compareLiveFloorUrgency, countLiveFloorActions, getLiveFloorUrgency } from "../liveFloorUrgency";
import { getTvStationLayout } from "../tvStationPaging";

const date = "2026-12-24";
const wallClock = `${date}T07:00:00`;
const scheduledMs = Date.parse("2026-12-23T23:00:00Z");
const minute = 60_000;

function roast(floorStage: LiveFloorStage, clock = wallClock, tagCode = "P1") {
  return {
    floorStage,
    scheduledTahiTime: clock,
    scheduledSalangTime: clock,
    scheduledDepartureTime: clock,
    tagCode,
    priorityIndex: 0,
    scheduleId: 0,
  };
}

describe("PH Live Floor urgency", () => {
  const cases = [
    ["Queued", [
      [-16, null, null],
      [-15, "soon", "⏰ Tahi in 15m"],
      [-1, "soon", "⏰ Tahi in 1m"],
      [0, "due", "⏰ TAHI NOW"],
      [10, "due", "⏰ TAHI NOW"],
      [11, "overdue", "🚨 LATE TAHI (+11m)"],
    ]],
    ["Tahi", [
      [-11, null, null],
      [-10, "soon", "🔥 Salang in 10m"],
      [0, "due", "🔥 SALANG NOW"],
      [5, "due", "🔥 SALANG NOW"],
      [6, "overdue", "🚨 LATE SALANG (+6m)"],
    ]],
    ["WaitingForSalang", [
      [-11, null, null],
      [-10, "soon", "🔥 Salang in 10m"],
      [0, "due", "🔥 SALANG NOW"],
      [5, "due", "🔥 SALANG NOW"],
      [6, "overdue", "🚨 LATE SALANG (+6m)"],
    ]],
    ["Packing", [
      [-16, null, null],
      [-15, "soon", "📦 Pack · 15m left"],
      [0, "overdue", "🚨 LATE PACK (+0m)"],
      [5, "overdue", "🚨 LATE PACK (+5m)"],
    ]],
    ["Finished", [
      [-11, null, null],
      [-10, "soon", "🛵 Departs in 10m"],
      [0, "overdue", "🛵 HANDOFF NOW (+0m)"],
      [8, "overdue", "🛵 HANDOFF NOW (+8m)"],
    ]],
  ] as const;

  for (const [stage, thresholds] of cases) {
    it(`classifies ${stage} at each threshold`, () => {
      for (const [offset, level, badge] of thresholds) {
        const urgency = getLiveFloorUrgency(roast(stage), date, scheduledMs + offset * minute);
        assert.deepEqual(urgency, level ? { level, badge, scheduledMs } : null, `${offset} minutes`);
      }
    });
  }

  it("uses the Philippine calendar day even before the UTC calendar rolls over", () => {
    const queued = roast("Queued");
    assert.equal(getLiveFloorUrgency(queued, "2026-12-23", scheduledMs), null);
    assert.equal(getLiveFloorUrgency(queued, "2026-12-25", scheduledMs), null);
    assert.equal(getLiveFloorUrgency(queued, date, scheduledMs)?.level, "due");
    const midnight = Date.parse("2026-12-23T16:00:00Z");
    const overnight = roast("Queued", "2026-12-23T23:49:00");
    assert.equal(getLiveFloorUrgency(overnight, date, midnight - 1), null);
    assert.equal(getLiveFloorUrgency(overnight, date, midnight)?.badge, "🚨 LATE TAHI (+11m)");
  });

  it("compares overnight wall clocks and explicit offsets as the same instant", () => {
    const overnightNow = Date.parse("2026-12-23T16:04:00Z");
    for (const salang of ["2026-12-23T23:58:00", "2026-12-23T23:58:00+08:00", "2026-12-23T15:58:00Z"]) {
      assert.equal(getLiveFloorUrgency(roast("Tahi", salang), date, overnightNow)?.badge, "🚨 LATE SALANG (+6m)");
    }
  });

  it("uses the active stage's effective clock and ignores missing or invalid timestamps", () => {
    const item = {
      ...roast("Packing"),
      scheduledTahiTime: `${date}T12:00:00`,
      scheduledSalangTime: `${date}T18:00:00`,
    };
    assert.equal(getLiveFloorUrgency(item, date, scheduledMs)?.badge, "🚨 LATE PACK (+0m)");
    for (const invalid of [undefined, null, "", "bad timestamp", date]) {
      assert.equal(getLiveFloorUrgency({ ...item, scheduledDepartureTime: invalid }, date, scheduledMs), null);
    }
    assert.equal(getLiveFloorUrgency(roast("Queued"), date, scheduledMs - 1)?.badge, "⏰ Tahi in 1m");
  });

  it("leaves OnFire/Salang, Out, and unsupported stages to their existing behavior", () => {
    assert.equal(getLiveFloorUrgency(roast("Salang"), date, scheduledMs), null);
    assert.equal(getLiveFloorUrgency(roast("Out"), date, scheduledMs), null);
    assert.equal(getLiveFloorUrgency(roast("Cancelled" as LiveFloorStage), date, scheduledMs), null);
  });

  it("sorts severity, elapsed time and numeric tags, and counts only due and overdue", () => {
    const entries = [
      roast("Queued", `${date}T07:01:00`, "P7"),
      roast("Packing", `${date}T06:50:00`, "P5"),
      roast("Packing", `${date}T06:57:00`, "P10"),
      roast("Packing", `${date}T06:57:00`, "P2"),
      roast("WaitingForSalang", `${date}T06:50:00`, "P11"),
      roast("Queued", wallClock, "R1"),
      roast("Finished", `${date}T07:30:00`, "P6"),
    ].map((item) => ({ item, urgency: getLiveFloorUrgency(item, date, scheduledMs) }));

    assert.equal(countLiveFloorActions(entries.map(({ urgency }) => urgency)), 5);
    assert.deepEqual(entries.sort(compareLiveFloorUrgency).map(({ item }) => item.tagCode), [
      "P11", "P5", "P2", "P10", "R1", "P7", "P6",
    ]);
  });
});

describe("TV station page capacity", () => {
  it("switches to eight two-column tiles after four cards", () => {
    assert.equal(getTvStationLayout(4).compact, false);
    assert.equal(getTvStationLayout(4).pageSize, 4);
    assert.equal(getTvStationLayout(5).compact, true);
    assert.equal(getTvStationLayout(5).pageSize, 8);
  });

  it("reduces the page size if the available height with gaps requires it", () => {
    assert.equal(getTvStationLayout(20, 232).pageSize, 8);
    assert.equal(getTvStationLayout(20, 231).pageSize, 6);
    assert.equal(getTvStationLayout(20, 100).pageSize, 2);
  });
});
