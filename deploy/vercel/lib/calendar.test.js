const assert = require("node:assert/strict");
const { test } = require("node:test");
const { readMonth, watchDates } = require("./calendar");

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
    ["2026-12", ["2026-12-06", "2026-12-07"]], ["2027-01", ["2027-01-20"]],
  ]);
  assert.deepEqual(pendingDates, ["2027-02-02"]);
});

test("reads explicitly added weekdays without treating an unpublished added date as closed", (t) => {
  const node = (textContent) => ({ textContent });
  const room = { querySelector: (tag) => node(tag === "span" ? "일반실 : 2" : "예약가능") };
  const cells = [{}, {}];
  for (let day = 1; day <= 31; day++) {
    cells.push({
      querySelector: (selector) => selector === ".day > span" ? node(day) : null,
      querySelectorAll: () => day === 4 || day === 7 ? [room] : [],
      classList: { contains: () => false },
    });
  }
  globalThis.document = {
    querySelectorAll: () => [node("2026"), node("12")],
    querySelector: () => ({ getClientRects: () => [1], querySelectorAll: () => cells }),
  };
  t.after(() => { delete globalThis.document; });
  const result = readMonth("2026-12", ["2026-12-04"], ["2026-12-07", "2026-12-08"]);
  assert.deepEqual(result.rooms.map(entry => entry.date), ["2026-12-04", "2026-12-07"]);
  assert.deepEqual(result.closedDates, []);
  assert.deepEqual(result.pendingDates, ["2026-12-08"]);
});
