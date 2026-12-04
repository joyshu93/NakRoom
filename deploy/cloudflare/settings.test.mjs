import assert from "node:assert/strict";
import { test } from "node:test";
import { applyCommand, settingsFor, shouldScan } from "./settings.mjs";

const day = "2026-12-03";
const seoul = (time) => Date.parse(day + "T" + time + ":00+09:00");

test("keeps divisor intervals aligned to the hour across midnight", () => {
  for (const [interval, times] of [
    [5, ["06:00", "11:05", "23:55", "00:10", "01:55"]],
    [15, ["06:00", "11:15", "11:30", "11:45", "00:00", "01:45"]],
    [30, ["06:00", "14:30", "23:30", "00:00", "01:30"]],
  ]) {
    for (const time of times) assert.equal(shouldScan(seoul(time), interval), true, time);
    for (const time of ["02:00", "05:45", "11:01", "23:58"]) {
      assert.equal(shouldScan(seoul(time), interval), false, time);
    }
  }
});

test("anchors other intervals at 06:00 and keeps the cadence across midnight", () => {
  for (const time of ["06:00", "06:13", "07:05", "23:59", "00:12", "01:56"]) {
    assert.equal(shouldScan(seoul(time), 13), true, time);
  }
  for (const time of ["00:00", "02:09", "05:59"]) {
    assert.equal(shouldScan(seoul(time), 13), false, time);
  }
});

test("rejects intervals above the free estimate without replacing saved settings", () => {
  const now = seoul("12:00");
  const existing = settingsFor(undefined, now);
  const changed = applyCommand(existing, "/interval 30", now);
  assert.equal(changed.settings.interval, 30);
  assert.match(changed.reply, /매시 00분/);
  const refused = applyCommand(changed.settings, "/interval 5", now);
  assert.equal(refused.settings.interval, 30);
  assert.match(refused.reply, /10.60시간.*4시간/);
});

test("adds multiple dates, rejects invalid dates, and removes only requested additions", () => {
  const now = seoul("12:00");
  const settings = settingsFor(undefined, now);
  const added = applyCommand(settings, "/add 2026-12-04, 2027-01-06 2026-12-04 2027-01-05", now);
  assert.deepEqual(settings.dates, ["2026-12-04", "2027-01-06"]);
  assert.match(added.reply, /화요일 휴관/);
  assert.equal(applyCommand(settings, "/add 2026-12-08", now).reply, "화요일 휴관 · 감시 제외");
  applyCommand(settings, "/add 2027-02-29 2027-01-07", now);
  assert.deepEqual(settings.dates, ["2026-12-04", "2027-01-06"]);
  applyCommand(settings, "/remove 2026-12-04", now);
  assert.deepEqual(settings.dates, ["2027-01-06"]);
  assert.deepEqual(settingsFor(settings, Date.parse("2027-01-07T00:00:00+09:00")).dates, []);
});
