import { koreanPublicHolidays } from "./korean-holidays.mjs";
import { closureWeekday, dateWithWeekday, isoDay, weekdays } from "./settings.mjs";

export function mainKeyboard(isOwner) {
  const rows = [["내 감시 날짜", "사용법"], ["날짜 추가", "날짜 삭제"]];
  if (isOwner) rows.push(["감시 간격", "공동작업자"]);
  return rows;
}

export function menuGuide(isOwner) {
  return [
    "NakRoom 사용법",
    "감시 날짜 · 기본 금·토 + 내가 추가한 날짜",
    "날짜 추가 · 달력에서 원하는 날짜 선택",
    "날짜 삭제 · 내 목록에서 날짜 선택",
    "내 감시 날짜 · 추가한 날짜와 최근 조회 확인",
    "감시 시간마다 잔여 객실 알림 · 빈방이 없으면 한 줄 안내",
    ...(isOwner ? ["감시 간격 · 공통 간격 변경", "공동작업자 · 초대 링크 발급과 등록 관리"] : []),
  ].join("\n");
}

const monthFor = (today) => today.slice(0, 7);
const dateInMonth = (month, day) => month + "-" + String(day).padStart(2, "0");
const rowsOf = (list, width) => Array.from({ length: Math.ceil(list.length / width) },
  (_, index) => list.slice(index * width, (index + 1) * width));

function shiftMonth(month, offset) {
  const [year, number] = month.split("-").map(Number);
  return new Date(Date.UTC(year, number - 1 + offset, 1)).toISOString().slice(0, 7);
}

export function calendarView(menu, today, dates, notice) {
  const [year, number] = menu.month.split("-").map(Number);
  const firstWeekday = new Date(Date.UTC(year, number - 1, 1)).getUTCDay();
  const days = new Date(Date.UTC(year, number, 0)).getUTCDate();
  const slots = Math.ceil((firstWeekday + days) / 7) * 7;
  const registered = new Set(dates);
  const holidayDays = [];
  const watchedDays = [];
  const button = (text, action = "idle") => ({ text, callback_data: `cal:${menu.id}:${menu.month}:${action}` });
  const cells = Array.from({ length: slots }, (_, index) => {
    const day = index - firstWeekday + 1;
    if (day < 1 || day > days) return button("·");
    const date = dateInMonth(menu.month, day);
    if (date < today) return button("·");
    const weekday = index % 7;
    if (weekday === closureWeekday) return button("·");
    const holiday = weekday === 0 || weekday === 6 || koreanPublicHolidays.has(date);
    if (holiday) holidayDays.push(day);
    if (registered.has(date)) watchedDays.push(holiday ? `🔴${day}` : String(day));
    return button(String(day), day);
  });
  const navigation = menu.month > monthFor(today) ? [button("‹ 이전 달", "prev")] : [];
  navigation.push(button("다음 달 ›", "next"));
  const reply = [`${year}년 ${number}월 · 날짜 추가`,
    notice ?? "여러 날짜는 차례로 선택 · 미오픈 날짜는 공개 후 조회"];
  if (holidayDays.length) reply.push(`🔴 주말·공휴일 · ${holidayDays.join(", ")}`);
  if (watchedDays.length) reply.push(`👁 내가 추가한 날짜 · ${watchedDays.join(", ")}`);
  return { reply: reply.join("\n"), inlineKeyboard: [weekdays.map(day => button(day)), ...rowsOf(cells, 7),
    navigation, [button("완료", "done")]] };
}

export function planCalendarButton(data, menu, today) {
  const match = /^cal:([a-f\d]{12}):(\d{4}-\d{2}):(prev|next|done|[1-9]\d?)$/.exec(data);
  if (!match || menu?.mode !== "add" || match[1] !== menu.id || match[2] !== menu.month) return null;
  const action = match[3];
  if (action === "done") return { reply: "날짜 선택 완료", menu: null };
  if (action === "next" || action === "prev") {
    const shifted = shiftMonth(menu.month, action === "next" ? 1 : -1);
    return { menu: { ...menu, month: shifted < monthFor(today) ? monthFor(today) : shifted } };
  }
  return { command: "/add " + dateInMonth(menu.month, Number(action)), menu };
}

function manualDate(value, month) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const match = /^(\d{1,2})[/-](\d{1,2})$/.exec(value);
  if (!match) return value;
  return dateInMonth(month.slice(0, 4) + "-" + match[1].padStart(2, "0"), Number(match[2]));
}

export function menuKeyboard(menu, dates, members, isOwner) {
  if (menu?.mode === "remove") return [...rowsOf(dates.map(dateWithWeekday), 2), ["완료"]];
  if (menu?.mode === "interval") return [["15분", "20분", "30분"], ["5분", "10분", "60분"], ["완료"]];
  if (menu?.mode === "members") return [["초대 링크", "등록 목록"], ["등록 해제", "완료"]];
  if (menu?.mode === "revoke") return [...rowsOf(members.map(({ number }) => number + "번"), 5), ["완료"]];
  return mainKeyboard(isOwner);
}

export function planMenu(text, current, dates, members, isOwner, now) {
  const today = isoDay.format(new Date(now));
  let menu = current;
  const input = text.trim();
  if (input.startsWith("/")) return { command: input, menu: null };
  if (input === "완료" || input === "메뉴") return { reply: "NakRoom 메뉴", menu: null };
  if (input === "사용법") return { reply: menuGuide(isOwner), menu: null };
  if (input === "내 감시 날짜") return { command: "/status", menu: null };
  if (input === "날짜 추가") return { reply: "날짜 추가", openCalendar: true, menu: null };
  if (input === "날짜 삭제") {
    return dates.length
      ? { reply: "삭제할 날짜 선택", menu: { mode: "remove" } }
      : { reply: "추가한 날짜 없음", menu: null };
  } else if (isOwner && input === "감시 간격") {
    return { reply: "조회 간격 선택 · 분 단위 숫자 입력도 가능", menu: { mode: "interval" } };
  } else if (isOwner && input === "공동작업자") {
    return { reply: "공동작업자 관리", menu: { mode: "members" } };
  } else if (isOwner && input === "초대 링크") {
    return { command: "/invite", menu: { mode: "members" } };
  } else if (isOwner && input === "등록 목록") {
    return { command: "/members", menu: { mode: "members" } };
  } else if (isOwner && input === "등록 해제") {
    return members.length
      ? { reply: "등록 해제할 번호 선택", menu: { mode: "revoke" } }
      : { reply: "등록된 공동작업자 없음", menu: { mode: "members" } };
  } else if (menu?.mode === "add") {
    if (input === "다음 달" || input === "이전 달") {
      const month = shiftMonth(menu.month, input === "다음 달" ? 1 : -1);
      menu = { ...menu, month: month < monthFor(today) ? monthFor(today) : month };
    } else {
      const selected = input.split(/[\s,]+/).map(item => manualDate(item, menu.month));
      return { command: "/add " + selected.join(" "), menu };
    }
  } else if (menu?.mode === "remove") {
    const selected = input.split(/[\s,]+/).map(item => manualDate(item.replace(/\([일월화수목금토]\)$/, ""), monthFor(today)));
    return { command: "/remove " + selected.join(" "), menu };
  } else if (isOwner && menu?.mode === "interval") {
    return { command: "/interval " + input.replace(/분$/, "").trim(), menu: null };
  } else if (isOwner && menu?.mode === "revoke") {
    return { command: "/revoke " + input.replace(/번$/, ""), menu: { mode: "members" } };
  } else {
    return { reply: "아래 메뉴에서 선택", menu: null };
  }
  return { menu };
}
