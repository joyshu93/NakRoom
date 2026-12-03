import { applyCommand, isoDay, settingsFor } from "./settings.mjs";
import { calendarView, mainKeyboard, menuGuide, menuKeyboard, planCalendarButton, planMenu } from "./menu.mjs";
import { usageSummary } from "./usage.mjs";

export const ownerKey = "owner";
const inviteLifetime = 24 * 60 * 60 * 1000;
const localTime = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
});

export function communityFor(stored) {
  return stored ?? { nextNumber: 1, members: [], invite: null };
}

export function recipients(settings, community, defaultDates = []) {
  const sharedDates = defaultDates.filter(date => {
    const weekday = new Date(date + "T00:00:00Z").getUTCDay();
    return weekday === 5 || weekday === 6;
  });
  return [
    { key: ownerKey, dates: new Set([...defaultDates, ...settings.dates]) },
    ...community.members.map(member => ({
      key: "member-" + member.number, chatId: member.chatId, dates: new Set([...sharedDates, ...member.dates]),
    })),
  ];
}

export function communityCommand(settings, community, input, now, monitoring, activeMenu) {
  const { isOwner, chatId, callbackData } = input;
  const member = community.members.find(entry => entry.chatId === chatId);

  if (!isOwner && !member) {
    if (callbackData !== undefined) return null;
    const [name, code, ...extra] = input.text.trim().split(/\s+/);
    const invite = community.invite;
    if (name.split("@")[0] !== "/start" || extra.length ||
        !invite || invite.expiresAt <= now || code !== invite.code) return null;
    const number = community.nextNumber++;
    community.members.push({ number, chatId, dates: [] });
    community.invite = null;
    return { reply: `참여자 ${number}번 · 등록 완료\n\n` + menuGuide(false),
      menu: null, keyboard: mainKeyboard(false) };
  }

  const current = isOwner ? settings : { ...settingsFor(member, now), interval: settings.interval };
  const today = isoDay.format(new Date(now));
  const planned = callbackData === undefined
    ? planMenu(input.text, activeMenu, current.dates, community.members, isOwner, now)
    : planCalendarButton(callbackData, activeMenu, today);
  if (!planned) return null;
  const { reply, command, menu, openCalendar } = planned;
  if (openCalendar) return { reply, openCalendar, menu };
  const result = command ? manageCommand(settings, community, current, input, command, now, monitoring, member) : { reply };
  if (!result) return null;
  if (menu?.mode === "add") {
    const calendar = menu.id ? menu : { ...menu, id: crypto.randomUUID().replaceAll("-", "").slice(0, 12) };
    return { ...calendarView(calendar, today, current.dates, result.reply), menu: calendar };
  }
  if (callbackData !== undefined) return { ...result, menu: null, inlineKeyboard: [] };
  const nextMenu = menu?.mode === "remove" && !current.dates.length ? null : menu;
  const keyboard = menuKeyboard(nextMenu, current.dates, community.members, isOwner);
  return { ...result, menu: nextMenu, keyboard };
}

function manageCommand(settings, community, current, { isOwner }, text, now, monitoring, member) {
  const [raw, ...args] = text.trim().split(/\s+/);
  const command = raw.split("@")[0];
  if (["/start", "/help"].includes(command)) return { reply: menuGuide(isOwner) };
  if (isOwner && command === "/invite") {
    const code = "invite_" + crypto.randomUUID().replaceAll("-", "");
    community.invite = { code, expiresAt: now + inviteLifetime };
    return { reply: "초대 링크 발급 완료 · 1회용 · 24시간 유효\n새 링크 발급 시 이전 미사용 링크 만료",
      inviteCode: code };
  }
  if (isOwner && command === "/members") {
    if (!community.members.length) return { reply: "등록된 공동작업자 없음" };
    return { reply: ["공동작업자", ...community.members.map(entry =>
      `${entry.number}번 · 감시 날짜 ${settingsFor(entry, now).dates.length}개`)].join("\n") };
  }
  if (isOwner && command === "/revoke") {
    const number = Number(args[0]);
    const index = community.members.findIndex(entry => entry.number === number);
    if (args.length !== 1 || !/^\d+$/.test(args[0]) || index === -1) {
      return { reply: "등록 번호 확인 필요 · 공동작업자 → 등록 목록" };
    }
    community.members.splice(index, 1);
    return { reply: `참여자 ${number}번 · 등록 해제 완료` };
  }

  const usage = usageSummary(monitoring?.scanCpuHistory, now);
  const result = applyCommand(current, text, now, isOwner, usage.secondsPerScan);
  if (!result) return null;
  if (!isOwner) member.dates = result.settings.dates;

  let { reply } = result;
  if (command === "/status") {
    const [year, month] = isoDay.format(new Date(now)).split("-").map(Number);
    const nextMonth = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 7);
    const pending = new Set(monitoring?.pendingDates);
    const waiting = current.dates.filter(date => pending.has(date) || date.slice(0, 7) > nextMonth);
    if (waiting.length) reply += "\n조회 대기 · " + waiting.join(", ");
    const lastCheck = monitoring?.lastSuccessfulCheck ??
      (monitoring?.status === "calendar_read" ? monitoring.lastChecked : null);
    const lastAlert = monitoring?.lastAlerts?.[isOwner ? ownerKey : "member-" + member.number];
    if (lastCheck) reply += "\n최근 정상 조회 " + localTime.format(new Date(lastCheck));
    if (lastAlert) reply += "\n내 최근 알림 " + localTime.format(new Date(lastAlert));
  }
  return { reply };
}
