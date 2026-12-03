import assert from "node:assert/strict";
import { test } from "node:test";
import { applyScan } from "./availability.mjs";

const date = "2026-12-04";
const room = (count) => ({ date, room: "일반실", count });
const scan = (rooms, closedDates = []) => ({ today: "2026-12-03", rooms, closedDates });

test("detects reopening after a full-day closure and sends each observed change once", () => {
  const initial = applyScan([], scan([room(2)]));
  assert.match(initial.messages[0].text, /빈방 확인/);
  const closure = applyScan(initial.availability, scan([], [date]));
  assert.deepEqual(closure.messages, []);
  const reopened = applyScan(closure.availability, scan([room(2)]));
  assert.match(reopened.messages[0].text, /예약 가능으로 변경/);
  assert.deepEqual(applyScan(reopened.availability, scan([room(2)])).messages, []);
});

test("detects reopening after a day first seen closed, plus a later increase", () => {
  const closure = applyScan([], scan([], [date]));
  const opened = applyScan(closure.availability, scan([room(1)]));
  assert.match(opened.messages[0].text, /예약 가능으로 변경/);
  assert.match(applyScan(opened.availability, scan([room(2)])).messages[0].text, /잔여 객실 증가/);
});

test("keeps the prior count for a day without a published status", () => {
  const unknown = applyScan([room(2)], scan([]));
  assert.deepEqual(unknown.availability, [room(2)]);
  assert.deepEqual(unknown.messages, []);
});
