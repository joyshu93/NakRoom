const roomKey = ({ date, room }) => JSON.stringify([date, room]);

export function applyScan(previous, scan) {
  const closed = new Set(scan.closedDates);
  const previouslyClosed = new Set(previous.filter(entry => entry.closed).map(entry => entry.date));
  const rooms = new Map(previous.filter(({ date }) => date >= scan.today).map(entry => [
    roomKey(entry), closed.has(entry.date) ? { ...entry, count: 0 } : entry,
  ]));
  const messages = [];
  const sorted = [...scan.rooms].sort((a, b) => a.date.localeCompare(b.date) || a.room.localeCompare(b.room, "ko"));
  for (const entry of sorted) {
    const key = roomKey(entry);
    const old = rooms.get(key);
    if (entry.count > (old?.count ?? 0)) {
      const weekday = new Date(entry.date + "T00:00:00Z").getUTCDay();
      const reopened = old || previouslyClosed.has(entry.date);
      const reason = old?.count > 0 ? "잔여 객실 증가" : reopened ? "예약 가능으로 변경" : "빈방 확인";
      messages.push(`${entry.date.slice(5).replace("-", "/")}(${"일월화수목금토"[weekday]}) ${entry.room} ${entry.count}개 · ${reason}`);
    }
    rooms.set(key, entry);
  }
  for (const date of scan.closedDates) {
    rooms.set(roomKey({ date, room: "" }), { date, room: "", count: 0, closed: true });
  }
  for (const { date } of scan.rooms) rooms.delete(roomKey({ date, room: "" }));
  return { availability: [...rooms.values()], messages };
}
