import { koreanPublicHolidays } from "./korean-holidays.mjs";
import { closureWeekday, weekdays } from "./settings.mjs";

export function calendarPage() {
  const nonce = crypto.randomUUID().replaceAll("-", "");
  const html = `<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>NakRoom 날짜 추가</title>
  <style nonce="${nonce}">
    :root {
      color-scheme: light;
      --page: #fff;
      --text: #202532;
      --muted: #596275;
      --line: #e4e8ee;
      --holiday: #b42328;
      --selected: #e7f2ee;
      --action: #166652;
      --action-text: #fff;
      font: 16px/1.45 system-ui, sans-serif;
    }
    :root[data-theme="dark"] {
      color-scheme: dark;
      --page: #191c24;
      --text: #f2f5fa;
      --muted: #b5bdcc;
      --line: #393d49;
      --holiday: #ff9797;
      --selected: #233e38;
      --action: #91d6bc;
      --action-text: #18241f;
    }
    *, *::before, *::after { box-sizing: border-box; }
    body { margin: 0; background: var(--page); color: var(--text); }
    main { margin: 0 auto; max-width: 420px; padding: 16px 12px max(16px, env(safe-area-inset-bottom)); }
    header { display: grid; grid-template-columns: 44px 1fr 44px; gap: 8px; align-items: center; text-align: center; }
    h1 { margin: 0; font-size: 1.25rem; font-weight: 700; }
    button { font: inherit; color: inherit; border: 0; cursor: pointer; -webkit-tap-highlight-color: transparent; }
    button:focus-visible { outline: 2px solid var(--action); outline-offset: -2px; }
    button:disabled { cursor: default; }
    .nav { min-height: 44px; background: transparent; border-radius: 10px; font-size: 1.6rem; }
    .nav:disabled { opacity: .35; }
    .week, .days { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 3px; text-align: center; }
    .week { margin-top: 10px; padding-bottom: 6px; color: var(--muted); font-size: .83rem; }
    .week .holiday, .day.holiday .day-number { color: var(--holiday); }
    .days { border-top: 1px solid var(--line); padding-top: 4px; }
    .day { min-width: 0; min-height: 44px; padding: 0; display: flex; align-items: center; justify-content: center;
      gap: 2px; border-radius: 9px; background: transparent; font-variant-numeric: tabular-nums; }
    .day.saved { background: var(--selected); }
    .day:disabled { opacity: .4; }
    .eye { font-size: .8rem; line-height: 1; color: var(--action); }
    .legend { margin: 10px 0 0; color: var(--muted); font-size: .8rem; }
    #status { margin: 8px 0; min-height: 1.45em; color: var(--muted); font-size: .86rem; }
    #done { width: 100%; min-height: 44px; border-radius: 10px; background: var(--action); color: var(--action-text); }
    #done:disabled { opacity: .5; }
  </style>
  <script src="https://telegram.org/js/telegram-web-app.js" defer></script>
</head>
<body>
  <main>
    <header>
      <button class="nav" id="previous" type="button" aria-label="이전 달" disabled>‹</button>
      <h1 id="month">날짜 추가</h1>
      <button class="nav" id="next" type="button" aria-label="다음 달" disabled>›</button>
    </header>
    <div class="week" aria-hidden="true">${weekdays.map((day, index) =>
      `<span${index === 0 || index === 6 ? ' class="holiday"' : ""}>${day}</span>`).join("")}</div>
    <section class="days" id="days" aria-labelledby="month"></section>
    <p class="legend">빨간 숫자 주말·공휴일 · 👁 내가 추가한 날짜 · 화요일 휴관</p>
    <p id="status" role="status">달력 불러오는 중…</p>
    <button id="done" type="button" hidden>완료</button>
  </main>
  <script type="module" nonce="${nonce}">
    import { startCalendar } from "/calendar/ui.js";
    startCalendar(${JSON.stringify([...koreanPublicHolidays])}, ${JSON.stringify(weekdays)}, ${closureWeekday});
  </script>
</body>
</html>`;
  return new Response(html, { headers: {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}' 'self' https://telegram.org; style-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; form-action 'none'`,
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
  } });
}
