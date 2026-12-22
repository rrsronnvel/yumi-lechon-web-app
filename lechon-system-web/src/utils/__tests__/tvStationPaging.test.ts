import assert from "node:assert/strict";
import { it } from "node:test";
import { getTvStationLayout } from "../tvStationPaging";

it("keeps quiet stations at four full-width cards on both TV heights", () => {
  for (const viewportHeight of [720, 900, 960, 1080]) {
    assert.equal(getTvStationLayout(4, 300, viewportHeight).compact, false);
    assert.equal(getTvStationLayout(4, 300, viewportHeight).pageSize, 4);
  }
});

it("fits ten cards at or above 960px and eight below", () => {
  for (const viewportHeight of [960, 1080]) {
    assert.equal(getTvStationLayout(9, 400, viewportHeight).rows, 5);
    assert.equal(getTvStationLayout(10, 400, viewportHeight).pageSize, 10);
  }
  for (const viewportHeight of [720, 900, 959]) {
    assert.equal(getTvStationLayout(9, 300, viewportHeight).rows, 4);
    assert.equal(getTvStationLayout(10, 300, viewportHeight).pageSize, 8);
  }
});

it("accounts for measured station space and row gaps before adding a row", () => {
  assert.equal(getTvStationLayout(20, 291, 1080).pageSize, 10);
  assert.equal(getTvStationLayout(20, 290, 1080).pageSize, 8);
  assert.equal(getTvStationLayout(20, 232, 720).pageSize, 8);
  assert.equal(getTvStationLayout(20, 231, 720).pageSize, 6);
  assert.equal(getTvStationLayout(20, 100, 720).pageSize, 2);
});
