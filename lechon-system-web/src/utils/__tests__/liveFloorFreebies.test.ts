import assert from "node:assert/strict";
import { it } from "node:test";
import { formatLiveFloorFreebies } from "../liveFloorFreebies";

it("replaces the legacy Option 3 discount label with the floor instruction", () => {
  for (const summary of ["Option 3 (Less ₱2k)", "Option 3 - Less ₱2,000"]) {
    assert.equal(formatLiveFloorFreebies(summary), "No Freebies (1× Sarsa)");
  }
  assert.equal(
    formatLiveFloorFreebies("🎄 Option 3 (Less ₱2k) • 3x Sarsa Only"),
    "🎄 Option 3 • 3x Sarsa Only",
  );
});

it("keeps prep details while dropping discounts, amounts and standalone peso symbols", () => {
  assert.equal(formatLiveFloorFreebies("2x Sarsa • 🚫 Less ₱2,000 (1p)"), "2x Sarsa");
  assert.equal(formatLiveFloorFreebies("Raw Innards | ₱12.50 | Sarsa ₱1M"), "Raw Innards | Sarsa");
  assert.equal(formatLiveFloorFreebies("Sarsa ₱"), "Sarsa");
  assert.equal(formatLiveFloorFreebies("₱15.50"), null);
  assert.equal(formatLiveFloorFreebies("No Freebies (1x Sarsa Only)"), "No Freebies (1x Sarsa Only)");
});
