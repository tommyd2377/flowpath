import test from "node:test";
import assert from "node:assert/strict";
import { todayReport } from "../lib/atlas/server/report-dates";

test("the briefing starts at New York midnight regardless of server or publisher time zone", () => {
  const at = Date.parse("2026-12-21T19:00:00Z");
  assert.equal(todayReport("2026-12-21T04:59:59.999Z", at), false);
  assert.equal(todayReport("2026-12-21T00:00:00-05:00", at), true);
  assert.equal(todayReport("2026-12-20T21:00:00-08:00", at), true);
  assert.equal(todayReport("2026-12-21T19:00:00.001Z", at), false);
  assert.equal(todayReport("2026-12-21T23:59:59-05:00", Date.parse("2026-12-22T05:00:00Z")), false);
  const summer = Date.parse("2026-07-21T13:00:00Z");
  assert.equal(todayReport("2026-07-21T03:59:59Z", summer), false);
  assert.equal(todayReport("2026-07-21T04:00:00Z", summer), true);
  assert.equal(todayReport("2026-03-08T04:59:59Z", Date.parse("2026-03-08T18:00:00Z")), false);
  assert.equal(todayReport("2026-11-01T04:00:00Z", Date.parse("2026-11-02T04:00:00Z")), false);
});

