import { activeMinutes, estimatedCpuHours, freeCpuHours } from "./usage.mjs";

const startMinute = 6 * 60;
const intervalDefault = 15;
const dateLimit = 80;
export const isoDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", dateStyle: "short" });
export const weekdays = Array.from("일월화수목금토");
export const closureWeekday = 2;

export function isWeeklyClosure(date) {
  return new Date(date + "T00:00:00Z").getUTCDay() === closureWeekday;
}

export function dateWithWeekday(date) {
  return `${date}(${weekdays[new Date(date + "T00:00:00Z").getUTCDay()]})`;
}

export function shouldScan(scheduledTime, interval) {
  const seoul = new Date(scheduledTime + 9 * 60 * 60 * 1000);
  const minute = seoul.getUTCHours() * 60 + seoul.getUTCMinutes();
  const sinceStart = (minute - startMinute + 1440) % 1440;
  return sinceStart < activeMinutes && sinceStart % interval === 0;
}

export function settingsFor(stored, now) {
  const today = isoDay.format(new Date(now));
  return {
    interval: stored?.interval ?? intervalDefault,
    dates: (stored?.dates ?? []).filter(day => day >= today && !isWeeklyClosure(day)),
  };
}

export function isDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + "T00:00:00Z");
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function applyCommand(settings, text, now, isOwner = true, secondsPerScan) {
  const [name, ...args] = text.trim().split(/[\s,]+/);
  const command = name.split("@")[0];
  const { interval, dates } = settings;
  let reply;
  if (command === "/interval") {
    if (!isOwner) return { reply: "공통 감시 간격 · 관리자만 변경 가능", settings };
    const next = Number(args[0]);
    if (args.length !== 1 || !/^\d{1,2}$/.test(args[0]) || next < 1 || next > 60) {
      reply = "간격은 1~60분 사이 정수로 입력";
    } else {
      const cpu = estimatedCpuHours(next, secondsPerScan);
      const estimate = `30일 예상 CPU ${cpu.toFixed(2)}시간 · 무료 한도 ${freeCpuHours}시간`;
      if (cpu >= freeCpuHours) {
        reply = `${next}분 · 무료 한도 초과 예상\n${estimate}\n현재 ${interval}분 유지`;
      } else {
        settings.interval = next;
        const starts = 60 % next === 0 ? "매시 00분 기준" : "오전 6시 기준";
        reply = `${next}분 간격 설정 완료 · ${starts}\n${estimate}\n실제 사용량은 같은 계정의 다른 프로젝트와 합산`;
      }
    }
  } else if (command === "/add" || command === "/remove") {
    const today = isoDay.format(new Date(now));
    if (!args.length || args.some(value => !isDate(value))) {
      reply = "날짜 선택 또는 YYYY-MM-DD 입력 · 여러 날짜는 공백이나 쉼표로 구분";
    } else if (command === "/add" && args.some(value => value < today)) {
      reply = "오늘부터 선택 가능 · 지난 날짜 제외";
    } else if (command === "/add") {
      const eligible = args.filter(date => !isWeeklyClosure(date));
      const combined = [...new Set([...dates, ...eligible])].sort();
      if (!eligible.length) {
        reply = "화요일 휴관 · 감시 제외";
      } else if (combined.length > dateLimit) {
        reply = `추가 날짜 최대 ${dateLimit}개`;
      } else {
        settings.dates = combined;
        const added = combined.filter(date => !dates.includes(date));
        if (added.length === 1) reply = `${dateWithWeekday(added[0])} 추가 완료`;
        else reply = added.length ? `날짜 ${added.length}개 추가 완료` : "이미 추가된 날짜";
        if (eligible.length < args.length) reply += "\n화요일 휴관 · 감시 제외";
      }
    } else {
      const removing = new Set(args);
      settings.dates = dates.filter(day => !removing.has(day));
      const removed = dates.filter(day => removing.has(day));
      reply = removed.length === 1 ? `${dateWithWeekday(removed[0])} 삭제 완료` : `날짜 ${removed.length}개 삭제 완료`;
      reply += " · 기본 금·토 감시 유지";
    }
  } else if (command === "/status") {
    reply = [
      `감시 간격 ${interval}분 · 한국 시간 06:00부터 다음 날 02:00 전까지`,
      "공통 감시 · 기본 금·토",
      dates.length ? "내가 추가한 날짜 · " + dates.join(", ") : "내가 추가한 날짜 없음",
      ...(isOwner ? [`30일 예상 CPU ${estimatedCpuHours(interval, secondsPerScan).toFixed(2)}시간 · 무료 한도 ${freeCpuHours}시간`] : []),
    ].join("\n");
  } else {
    return null;
  }
  return { reply, settings };
}
