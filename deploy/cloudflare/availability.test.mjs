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
    queueReports(state, scan, subscribers, [monday]);
    assert.equal(state.outbox.length, 1);
    assert.deepEqual(formatReport(state.outbox[0], dates), expected);
  }
});

test("sends an empty report to subscribers, and excludes unselected or unpublished dates", () => {
  const state = { outbox: [] };
  const subs = [{ key: "owner", dates: new Set([friday]) },
    { key: "guest", dates: new Set([monday]) }, { key: "empty", dates: new Set() }];
  queueReports(state, { defaultDates: [friday], rooms: [], pendingDates: [monday] }, subs, [monday]);
  assert.deepEqual(state.outbox.map(x => x.recipient), ["owner", "guest"]);
  assert.deepEqual(formatReport(state.outbox[0], new Set()), []);
  assert.deepEqual(formatReport(state.outbox[0], new Set([friday])), ["빈방 없음"]);
  assert.deepEqual(formatReport(state.outbox[1], new Set([monday])), ["공개된 감시 날짜 없음"]);
});
