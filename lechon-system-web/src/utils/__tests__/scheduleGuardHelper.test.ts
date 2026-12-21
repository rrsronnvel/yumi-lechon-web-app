import assert from "node:assert/strict";
import { it } from "node:test";
import { flipTargetAmPm, getScheduleWarning } from "../scheduleGuardHelper.ts";

const date = "2026-12-23";
const warningAt = (clock: string) => getScheduleWarning({ targetDeliveryTime: `${date}T${clock}`, fulfillment: 1 });

it("uses the overnight cutoff on both target and departure clocks", () => {
  for (const clock of ["22:00", "22:30", "22:59", "05:00", "12:00", "18:30"]) {
    assert.equal(warningAt(clock).hasWarning, false, clock);
    assert.equal(getScheduleWarning({
      targetDeliveryTime: `${date}T22:59`, riderDepartureTime: `${date}T${clock}`, fulfillment: 1,
    }).isOvernightDeparture, false, clock);
  }
  for (const clock of ["23:00", "00:00", "04:59"]) {
    assert.equal(warningAt(clock).isOvernightTarget, true, clock);
    assert.equal(getScheduleWarning({
      targetDeliveryTime: `${date}T12:00`, riderDepartureTime: `${date}T${clock}`, fulfillment: 1,
    }).isOvernightDeparture, true, clock);
  }
});

it("flips midnight to noon and brings the previous-day departure with it", () => {
  const warning = getScheduleWarning({
    targetDeliveryTime: `${date}T00:00`, riderDepartureTime: "2026-12-22T23:30", fulfillment: 1,
  });
  assert.equal(warning.isPreviousDayDeparture, true);
  assert.equal(warning.isOvernightDeparture, true);
  assert.match(warning.confirmation, /Dec 23, 12:00 AM \(Midnight\).*Dec 22, 11:30 PM/);
  assert.deepEqual(warning.fix, {
    label: "12:00 PM (Noon)", targetDeliveryTime: `${date}T12:00`, riderDepartureTime: `${date}T11:30`,
  });
  assert.equal(getScheduleWarning({ ...warning.fix, fulfillment: 1 }).hasWarning, false);
  assert.equal(getScheduleWarning({
    targetDeliveryTime: `${date}T22:00`, riderDepartureTime: "2026-12-22T22:30", fulfillment: 1,
  }).isPreviousDayDeparture, true);
});

it("flips AM and PM on the same calendar date and supplies a default delivery gap", () => {
  assert.deepEqual(flipTargetAmPm(`${date}T23:00`), { targetDeliveryTime: `${date}T11:00`, label: "11:00 AM" });
  assert.deepEqual(flipTargetAmPm(`${date}T01:30`), { targetDeliveryTime: `${date}T13:30`, label: "1:30 PM" });
  assert.equal(warningAt("00:00").fix?.riderDepartureTime, `${date}T11:30`);
});

it("skips Time TBD and invalid targets and limits cross-day warnings to Delivery", () => {
  const input = { targetDeliveryTime: `${date}T00:00`, riderDepartureTime: "2026-12-22T23:30", fulfillment: 1 };
  assert.equal(getScheduleWarning({ ...input, isTimeTbd: true }).hasWarning, false);
  for (const targetDeliveryTime of [null, "2026-02-30T00:00", `${date}T25:00`, date]) {
    assert.equal(getScheduleWarning({ ...input, targetDeliveryTime }).hasWarning, false);
    assert.equal(flipTargetAmPm(targetDeliveryTime), null);
  }
  assert.equal(getScheduleWarning({ ...input, fulfillment: 2 }).isPreviousDayDeparture, false);
});
