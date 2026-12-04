const assert = require("node:assert/strict");
const { test } = require("node:test");
const { readCalendar, readMonth, watchDates } = require("./calendar");

test("watches Fridays and Saturdays by default and allows individually added Sundays", () => {
  const { today, months, additional, pendingDates } = watchDates(new Date("2026-12-03T01:00:00Z"), [
    "2026-12-01", "2026-12-04", "2026-12-06", "2026-12-07", "2027-01-20", "2027-01-20",
    "2027-02-02", "2027-02-30",
  ]);
  assert.equal(today, "2026-12-03");
  const defaults = months.get("2026-12");
  assert.deepEqual(defaults.slice(0, 3), ["2026-12-04", "2026-12-05", "2026-12-11"]);
  assert.ok(defaults.includes("2026-12-31"));
  assert.deepEqual([...additional], [
    ["2026-12", ["2026-12-06", "2026-12-07"]],
  ]);
  assert.deepEqual(pendingDates, ["2027-01-20", "2027-02-02"]);
});

test("defers dates until 10:00 KST and opens month-end groups together", () => {
  const scheduled = ["2027-01-04"];
  const before = watchDates(new Date("2026-12-04T09:59:59+09:00"), scheduled);
  assert.deepEqual(before.pendingDates, scheduled);
  assert.equal(before.additional.has("2027-01"), false);
  const after = watchDates(new Date("2026-12-04T10:00:00+09:00"), scheduled);
  assert.deepEqual(after.additional.get("2027-01"), scheduled);

  for (const year of [2027, 2028]) {
    const lastFebruaryDay = year === 2028 ? 29 : 28;
    const group = Array.from({ length: 32 - lastFebruaryDay }, (_, i) => `${year}-03-${lastFebruaryDay + i}`);
    const cutoff = `${year}-02-${lastFebruaryDay}`;
    const unopened = watchDates(new Date(cutoff + "T09:59:59+09:00"), group);
    const opened = watchDates(new Date(cutoff + "T10:00:00+09:00"), group);
    const queried = [...opened.months.values(), ...opened.additional.values()].flat();
    assert.ok(group.every(date => unopened.pendingDates.includes(date)));
    assert.ok(group.every(date => queried.includes(date)));
  }
});

test("includes an unopened default date in the report without opening the next month", () => {
  const date = "2027-01-01";
  const { months, pendingDates, defaultDates } = watchDates(new Date("2026-12-01T09:00:00+09:00"));
  assert.ok(defaultDates.includes(date));
  assert.deepEqual(pendingDates, [date]);
  assert.equal(months.has("2027-01"), false);
});

test("reads explicitly added weekdays without treating an unpublished added date as closed", (t) => {
  const node = (textContent) => ({ textContent });
  const room = { querySelector: (tag) => node(tag === "span" ? "일반실 : 2" : "예약가능") };
  const unopenedRoom = { querySelector: (tag) => tag === "em" ? node("예약 예정") : null };
  const fullRoom = { querySelector: (tag) => node(tag === "span" ? "일반실 : 0" : "예약마감") };
  const cells = [{}, {}];
  for (let day = 1; day <= 31; day++) {
    cells.push({
      querySelector: (selector) => selector === ".day > span" ? node(day) : day === 5 ? node("오픈 예정") : null,
      querySelectorAll: () => ({ 4: [room], 7: [room, unopenedRoom], 9: [fullRoom] })[day] ?? [],
      classList: { contains: () => false },
    });
  }
  globalThis.document = {
    querySelectorAll: () => [node("2026"), node("12")],
    querySelector: () => ({ getClientRects: () => [1], querySelectorAll: () => cells }),
  };
  t.after(() => { delete globalThis.document; });
  const result = readMonth("2026-12", ["2026-12-04", "2026-12-05"], ["2026-12-07", "2026-12-08", "2026-12-09"]);
  assert.deepEqual(result.rooms.map(({ date, count }) => [date, count]), [
    ["2026-12-04", 2], ["2026-12-07", 2], ["2026-12-09", 0],
  ]);
  assert.deepEqual(result.closedDates, []);
  assert.deepEqual(result.pendingDates, ["2026-12-05", "2026-12-07", "2026-12-08"]);
});

test("uses the ready calendar snapshot once per month and releases it", async () => {
  const reads = [];
  const page = {
    async click() { reads.push("next"); },
    async waitForFunction(read, options, month) {
      assert.equal(read, readMonth);
      reads.push(month);
      return {
        async jsonValue() { return { rooms: [], closedDates: [], pendingDates: [] }; },
        async dispose() { reads.push("released"); },
      };
    },
  };
  await readCalendar(page, new Date("2026-12-04T01:00:00Z"), []);
  assert.deepEqual(reads, ["2026-12", "released", "next", "2027-01", "released"]);
});
