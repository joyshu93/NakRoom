export function queueReports(state, scan, subscribers, watchDates) {
  const waiting = new Map(state.outbox.filter(entry => entry.type === "report")
    .map((entry, index) => [entry.recipient, index]));
  const ordered = [...subscribers].sort((a, b) =>
    (waiting.get(a.key) ?? Number.MAX_SAFE_INTEGER) - (waiting.get(b.key) ?? Number.MAX_SAFE_INTEGER));
  const queried = new Set([...scan.defaultDates, ...watchDates]);
  const pending = new Set(scan.pendingDates);
  state.outbox = state.outbox.filter(entry => entry.type === "login" || entry.type === "notice");
  for (const { key, dates } of ordered) {
    if (!dates.size) continue;
    state.outbox.push({
      type: "report", recipient: key, dates: [...dates],
      rooms: scan.rooms.filter(room => room.count > 0 && dates.has(room.date)),
      pendingDates: [...dates].filter(date => pending.has(date) || !queried.has(date)),
    });
  }
  delete state.availability;
  delete state.memberAvailability;
}

export function formatReport(report, dates) {
  const included = report.dates.filter(date => dates.has(date));
  if (!included.length) return [];
  const byDay = new Map();
  const rooms = report.rooms.filter(room => dates.has(room.date))
    .sort((a, b) => a.date.localeCompare(b.date) || a.room.localeCompare(b.room, "ko"));
  for (const { date, room, count } of rooms) {
    if (!byDay.has(date)) byDay.set(date, []);
    byDay.get(date).push(`${room} ${count}개`);
  }
  if (!byDay.size) {
    const pending = new Set(report.pendingDates);
    if (included.every(date => pending.has(date))) return ["공개된 감시 날짜 없음"];
    return [included.some(date => pending.has(date)) ? "확인된 빈방 없음" : "빈방 없음"];
  }
  const messages = [];
  let current = "";
  for (const [date, names] of byDay) {
    const weekday = new Date(date + "T00:00:00Z").getUTCDay();
    const header = date.slice(5).replace("-", "/") + "(" + "일월화수목금토"[weekday] + ")";
    const block = header + "\n" + names.join(" · ");
    if (current && current.length + block.length + 2 > 3800) {
      messages.push(current);
      current = "";
    }
    current += (current ? "\n\n" : "") + block;
  }
  if (current) messages.push(current);
  return messages;
}
