import assert from "node:assert/strict";
import { test } from "node:test";
import { formatReport, queueReports } from "./availability.mjs";

const friday = "2026-12-04";
const monday = "2026-12-07";
const dates = new Set([friday, monday]);

test("reports each date, room and count without links or change text on every scan", () => {
  const state = { outbox: [{ type: "room", text: "old change alert" }] };
  const scan = { defaultDates: [friday], rooms: [
    { date: monday, room: "일반실", count: 1 },
    { date: friday, room: "특실", count: 2 },
    { date: friday, room: "일반실", count: 3 },
    { date: friday, room: "마감 객실", count: 0 },
  ] };
  const subscribers = [{ key: "owner", dates }];
  const expected = ["12/04(금)\n일반실 3개 · 특실 2개\n\n12/07(월)\n일반실 1개"];
  for (const _ of [1, 2]) {
    queueReports(state, scan, subscribers);
    assert.equal(state.outbox.length, 1);
    assert.deepEqual(formatReport(state.outbox[0], dates), expected);
  }
});

test("skips subscribers with no available watched rooms and drops obsolete reports", () => {
  const notice = { type: "notice", kind: "quota", text: "usage warning" };
  const previous = { type: "report", recipient: "guest", dates: [monday], rooms: [], pendingDates: [monday] };
  const state = { outbox: [previous, notice] };
  const subs = [{ key: "owner", dates: new Set([friday]) },
    { key: "guest", dates: new Set([monday]) }, { key: "empty", dates: new Set() }];
  const scan = { defaultDates: [friday], rooms: [{ date: friday, room: "일반실", count: 1 }], pendingDates: [monday] };
  queueReports(state, scan, subs);
  assert.deepEqual(state.outbox.map(entry => entry.recipient), [undefined, "owner"]);
  assert.deepEqual(formatReport(state.outbox[1], new Set([monday])), []);
  assert.deepEqual(formatReport(previous, new Set([monday])), []);
  scan.rooms[0].count = 0;
  queueReports(state, scan, subs);
  assert.deepEqual(state.outbox, [notice]);
});
