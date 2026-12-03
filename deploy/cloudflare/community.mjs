import { applyCommand, settingsFor } from "./settings.mjs";

export const ownerKey = "owner";
const inviteLifetime = 24 * 60 * 60 * 1000;
const localTime = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
});

export function communityFor(stored) {
  return stored ?? { nextNumber: 1, members: [], invite: null };
}

export function recipients(settings, community, defaultDates = []) {
  return [
    { key: ownerKey, dates: new Set([...defaultDates, ...settings.dates]) },
    ...community.members.map(member => ({
      key: "member-" + member.number, chatId: member.chatId, dates: new Set(member.dates),
    })),
  ];
}

export function communityCommand(settings, community, input, now, monitoring) {
  const [raw, ...args] = input.text.trim().split(/\s+/);
  const command = raw.split("@")[0];
  const member = community.members.find(entry => entry.chatId === input.chatId);

  if (!input.isOwner && !member) {
    const invite = community.invite;
    if (command !== "/start" || args.length !== 1 ||
        !invite || invite.expiresAt <= now || args[0] !== invite.code) return null;
    const number = community.nextNumber++;
    community.members.push({ number, chatId: input.chatId, dates: [] });
    community.invite = null;
    return { reply: `NakRoom 참여자 ${number}번으로 등록됐습니다.\n/add 2027-01-04 2027-01-08처럼 원하는 날짜를 등록하세요. /help에서 명령을 확인할 수 있습니다.` };
  }

  if (input.isOwner && command === "/invite") {
    const code = "invite_" + crypto.randomUUID().replaceAll("-", "");
    community.invite = { code, expiresAt: now + inviteLifetime };
    return { reply: "공동작업자 한 명에게 아래 링크를 보내세요. 24시간 동안 한 번 사용할 수 있습니다. 새 링크를 발급하면 이전 미사용 링크는 만료됩니다.", inviteCode: code };
  }
  if (input.isOwner && command === "/members") {
    if (!community.members.length) return { reply: "등록된 공동작업자가 없습니다." };
    return { reply: ["등록된 공동작업자", ...community.members.map(entry =>
      `${entry.number}번 · 감시 날짜 ${settingsFor(entry, now).dates.length}개`)].join("\n") };
  }
  if (input.isOwner && command === "/revoke") {
    const number = Number(args[0]);
    const index = community.members.findIndex(entry => entry.number === number);
    if (args.length !== 1 || !/^\d+$/.test(args[0]) || index === -1) {
      return { reply: "/members에서 참여자 번호를 확인하세요. 예: /revoke 1" };
    }
    community.members.splice(index, 1);
    return { reply: `참여자 ${number}번의 등록을 해제했습니다.` };
  }

  const current = input.isOwner ? settings : { ...settingsFor(member, now), interval: settings.interval };
  const result = applyCommand(current, input.text, now, input.isOwner);
  if (!result) return null;
  if (member && !input.isOwner) member.dates = result.settings.dates;

  let { reply } = result;
  if (command === "/status") {
    const lastCheck = monitoring?.lastSuccessfulCheck ??
      (monitoring?.status === "calendar_read" ? monitoring.lastChecked : null);
    const lastAlert = monitoring?.lastAlerts?.[input.isOwner ? ownerKey : "member-" + member.number];
    if (lastCheck) reply += "\n최근 정상 조회 " + localTime.format(new Date(lastCheck));
    if (lastAlert) reply += "\n내 최근 알림 " + localTime.format(new Date(lastAlert));
  }
  return { reply };
}
