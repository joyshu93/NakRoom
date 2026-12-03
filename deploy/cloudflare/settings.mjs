const startMinute = 6 * 60;
const activeMinutes = 20 * 60;
const intervalDefault = 15;
const cpuSecondsPerScan = 4.4;
const freeCpuHours = 4;
const dateLimit = 80;
export const isoDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", dateStyle: "short" });

export function shouldScan(scheduledTime, interval) {
  const seoul = new Date(scheduledTime + 9 * 60 * 60 * 1000);
  const minute = seoul.getUTCHours() * 60 + seoul.getUTCMinutes();
  const sinceStart = (minute - startMinute + 1440) % 1440;
  return sinceStart < activeMinutes && sinceStart % interval === 0;
}

export function estimatedCpuHours(interval) {
  return Math.ceil(activeMinutes / interval) * 30 * cpuSecondsPerScan / 3600;
}

export function settingsFor(stored, now) {
  const today = isoDay.format(new Date(now));
  return {
    interval: stored?.interval ?? intervalDefault,
    dates: (stored?.dates ?? []).filter(day => day >= today),
  };
}

function isDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + "T00:00:00Z");
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

const examples = [
  "/add 2027-01-04 2027-01-08 — 감시 날짜 추가",
  "/remove 2027-01-04 — 추가한 날짜 삭제",
  "/status — 현재 설정과 추가한 날짜 확인",
].join("\n");

export function applyCommand(settings, text, now, isOwner = true) {
  const [name, ...args] = text.trim().split(/[\s,]+/);
  const command = name.split("@")[0];
  const { interval, dates } = settings;
  let reply;
  if (command === "/interval") {
    if (!isOwner) return { reply: "공통 감시 간격은 관리자만 바꿀 수 있습니다.", settings };
    const next = Number(args[0]);
    if (args.length !== 1 || !/^\d{1,2}$/.test(args[0]) || next < 1 || next > 60) {
      reply = "간격은 1~60분의 정수로 입력해 주세요. 예: /interval 15";
    } else {
      const cpu = estimatedCpuHours(next);
      const estimate = `30일 예상 CPU ${cpu.toFixed(2)}시간 · 무료 한도 ${freeCpuHours}시간`;
      if (cpu >= freeCpuHours) {
        reply = `${next}분은 ${estimate}으로, 무료 범위에서 운영하기 어렵습니다. 현재 ${interval}분을 유지합니다.`;
      } else {
        settings.interval = next;
        const starts = 60 % next === 0 ? "매시 00분 기준" : "오전 6시 기준";
        reply = `${next}분 고정 간격을 저장했습니다. ${starts}으로 조회합니다.\n${estimate}\n실제 CPU와 같은 계정의 다른 프로젝트 사용량에 따라 여유가 달라집니다.`;
      }
    }
  } else if (command === "/add" || command === "/remove") {
    const today = isoDay.format(new Date(now));
    if (!args.length || args.some(value => !isDate(value))) {
      reply = "날짜는 YYYY-MM-DD로 입력하세요. 여러 날짜는 공백이나 쉼표로 구분하세요.";
    } else if (command === "/add" && args.some(value => value < today)) {
      reply = "오늘 이후의 날짜를 입력하세요. 오늘 날짜도 추가할 수 있습니다.";
    } else if (command === "/add") {
      const combined = [...new Set([...dates, ...args])].sort();
      if (combined.length > dateLimit) {
        reply = `추가 날짜는 최대 ${dateLimit}개까지 저장할 수 있습니다.`;
      } else {
        settings.dates = combined;
        reply = `추가한 감시 날짜 ${combined.length}개\n${combined.join(", ")}\n이번 달과 다음 달에 해당하는 날짜부터 조회합니다.`;
      }
    } else {
      const removing = new Set(args);
      settings.dates = dates.filter(day => !removing.has(day));
      reply = `추가 목록에서 ${dates.length - settings.dates.length}개를 삭제했습니다.`;
      if (isOwner) reply += " 기본 금·토·일 감시는 계속됩니다.";
    }
  } else if (command === "/status") {
    reply = [
      `감시 간격 ${interval}분 · 한국 시간 06:00부터 다음 날 02:00 전까지`,
      `30일 예상 CPU ${estimatedCpuHours(interval).toFixed(2)}시간 · 무료 한도 ${freeCpuHours}시간`,
      dates.length ? "추가한 날짜 " + dates.join(", ") : "추가한 날짜 없음",
    ].join("\n");
  } else if (command === "/help" || command === "/start") {
    reply = isOwner
      ? examples + "\n/interval 15 — 공통 감시 간격 변경\n/invite — 1회용 초대 링크 발급\n/members — 등록 번호 확인\n/revoke 1 — 참여자 등록 해제"
      : examples;
  } else {
    return null;
  }
  return { reply, settings };
}
