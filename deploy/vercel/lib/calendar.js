const reservationUrl = new URL(
  "https://korailretail.ezwel.com/pc/lodgement/corporate-lodge/reservation/guest/1003" +
  "?seasDivCd=1001&ldgPksnPlcyNo=1&ldgOrdAplNos=1&ldgClntRgmNo=2078&accmBrCd=11966"
);
const daySelector = ".tbl-calendar tbody td .day > span";
const oneDay = 86400000;

function watchDates(now = new Date(), extra = []) {
  const iso = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", dateStyle: "short" }).format(now);
  const today = new Date(iso + "T00:00:00Z");
  const year = today.getUTCFullYear();
  const month = today.getUTCMonth();
  const limit = new Date(Date.UTC(year, month + 1,
    Math.min(today.getUTCDate(), new Date(Date.UTC(year, month + 2, 0)).getUTCDate())));
  const months = new Map();
  for (let timestamp = today.getTime(); timestamp <= limit.getTime(); timestamp += oneDay) {
    const date = new Date(timestamp);
    const day = date.getUTCDay();
    const key = date.toISOString().slice(0, 10);
    if (day === 5 || day === 6 || key === "2026-12-31") {
      const monthKey = key.slice(0, 7);
      if (!months.has(monthKey)) months.set(monthKey, []);
      months.get(monthKey).push(key);
    }
  }
  const todayKey = today.toISOString().slice(0, 10);
  const currentMonth = todayKey.slice(0, 7);
  const nextMonth = limit.toISOString().slice(0, 7);
  const additional = new Map();
  const pendingDates = [];
  for (const date of new Set(extra)) {
    if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date < todayKey) continue;
    const parsed = new Date(date + "T00:00:00Z");
    if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) continue;
    const month = date.slice(0, 7);
    if (months.get(month)?.includes(date)) continue;
    if (month === currentMonth || month === nextMonth) {
      if (!additional.has(month)) additional.set(month, []);
      additional.get(month).push(date);
    } else {
      pendingDates.push(date);
    }
  }
  return { today: todayKey, currentMonth, months, additional, pendingDates };
}

function readMonth(monthKey, dates, extra = []) {
  const heading = [...document.querySelectorAll(".calendar-header .date-display span")];
  const table = document.querySelector(".tbl-calendar");
  if (heading.length !== 2 || !table?.getClientRects().length) return null;
  const [year, month] = monthKey.split("-").map(Number);
  if (Number(heading[0].textContent) !== year || Number(heading[1].textContent) !== month) return null;

  const offset = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const length = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const cells = [...table.querySelectorAll("tbody td")].slice(offset, offset + length);
  if (cells.length !== length ||
      cells.some((cell, index) => Number(cell.querySelector(".day > span")?.textContent) !== index + 1)) {
    return null;
  }
  const rooms = [];
  const closedDates = [];
  const pendingDates = [];
  const required = new Set(dates);
  function readDay(date) {
    const cell = cells[Number(date.slice(-2)) - 1];
    const entries = [...cell.querySelectorAll(".preview li")];
    if (!entries.length) {
      const placeholder = cell.querySelector(".day > em")?.textContent.trim();
      if (["휴관일", "예약마감"].includes(placeholder)) return { closed: true, rooms: [] };
      return required.has(date) && cell.classList.contains("pass") ? { rooms: [] } : null;
    }
    const names = new Set();
    const dayRooms = [];
    for (const entry of entries) {
      const match = entry.querySelector("span")?.textContent.trim().match(/^(.+?)\s*[:：]\s*(\d+)$/);
      const status = entry.querySelector("em")?.textContent.trim();
      if (!match || !["예약가능", "예약마감"].includes(status)) return null;
      const room = match[1].trim();
      const count = status === "예약가능" ? Number(match[2]) : 0;
      if (!room || names.has(room) || !Number.isSafeInteger(count) || (status === "예약가능" && count === 0)) {
        return null;
      }
      names.add(room);
      dayRooms.push({ date, room, count });
    }
    return { rooms: dayRooms };
  }
  for (const date of [...dates, ...extra]) {
    const day = readDay(date);
    if (!day) {
      if (required.has(date)) return null;
      pendingDates.push(date);
      continue;
    }
    if (day.closed) closedDates.push(date);
    rooms.push(...day.rooms);
  }
  return { rooms, closedDates, pendingDates };
}

async function readCalendar(page, now, extra) {
  const { today, currentMonth, months, additional, pendingDates } = watchDates(now, extra);
  const rooms = [];
  const closedDates = [];
  for (const month of [...new Set([...months.keys(), ...additional.keys()])].sort()) {
    const dates = months.get(month) ?? [];
    const added = additional.get(month) ?? [];
    try {
      if (month !== currentMonth) await page.click(".calendar-header .btn-next");
      await page.waitForFunction(readMonth, { polling: 200, timeout: 7000 }, month, dates, added);
      const snapshot = await page.evaluate(readMonth, month, dates, added);
      if (!snapshot) throw new Error("calendar_changed");
      rooms.push(...snapshot.rooms);
      closedDates.push(...snapshot.closedDates);
      pendingDates.push(...snapshot.pendingDates);
    } catch (error) {
      if (dates.length) throw error;
      pendingDates.push(...added);
    }
  }
  return { today, rooms, closedDates, pendingDates, defaultDates: [...months.values()].flat() };
}

module.exports = { daySelector, readCalendar, readMonth, reservationUrl, watchDates };
