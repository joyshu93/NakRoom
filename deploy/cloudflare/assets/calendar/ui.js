export async function startCalendar(holidays, weekdays, closureWeekday) {
  const app = window.Telegram?.WebApp;
  const title = document.getElementById("month");
  const days = document.getElementById("days");
  const status = document.getElementById("status");
  const previous = document.getElementById("previous");
  const next = document.getElementById("next");
  const done = document.getElementById("done");
  const range = new Set(holidays);
  const pending = new Set();
  let dates = new Set();
  let today;
  let month;
  let saves = Promise.resolve();

  if (!app?.initData) {
    status.textContent = "텔레그램 봇의 날짜 추가에서 달력을 열어 주세요.";
    return;
  }
  const updateTheme = () => { document.documentElement.dataset.theme = app.colorScheme; };
  updateTheme();
  app.onEvent("themeChanged", updateTheme);
  app.ready();
  done.hidden = false;
  done.addEventListener("click", () => app.close());

  async function requestDates(date) {
    const response = await fetch("/calendar/dates", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ initData: app.initData, date }),
    }).catch(() => null);
    if (!response) throw new Error("연결을 확인하고 다시 시도해 주세요.");
    if (response.status === 401) throw new Error("달력을 닫고 다시 열어 주세요.");
    if (response.status === 403) throw new Error("봇에 등록한 뒤 달력을 다시 열어 주세요.");
    if (!response.ok) throw new Error("날짜를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.");
    return response.json();
  }

  function render(focusDate) {
    const [year, number] = month.split("-").map(Number);
    const start = new Date(Date.UTC(year, number - 1, 1)).getUTCDay();
    const count = new Date(Date.UTC(year, number, 0)).getUTCDate();
    title.textContent = `${year}년 ${number}월`;
    previous.disabled = month <= today.slice(0, 7);
    next.disabled = month === "9999-12";
    const cells = Array.from({ length: start }, () => document.createElement("span"));
    let focusButton;
    for (let day = 1; day <= count; day++) {
      const date = `${month}-${String(day).padStart(2, "0")}`;
      const weekday = (start + day - 1) % 7;
      const holiday = range.has(date);
      const saved = dates.has(date);
      const cell = document.createElement("button");
      cell.type = "button";
      cell.className = "day";
      cell.classList.toggle("holiday", holiday || weekday === 0 || weekday === 6);
      cell.classList.toggle("saved", saved);
      const closed = weekday === closureWeekday;
      cell.disabled = date < today || closed || pending.has(date);
      cell.setAttribute("aria-label", `${number}월 ${day}일 ${weekdays[weekday]}요일${holiday ? ", 공휴일" : ""}${closed ? ", 휴관일" : ""}${saved ? ", 감시 날짜에 추가됨" : ""}`);
      const numberLabel = document.createElement("span");
      numberLabel.className = "day-number";
      numberLabel.textContent = String(day);
      cell.append(numberLabel);
      if (saved) {
        const eye = document.createElement("span");
        eye.className = "eye";
        eye.setAttribute("aria-hidden", "true");
        eye.textContent = "👁︎";
        cell.append(eye);
      }
      cell.addEventListener("click", () => save(date, cell));
      if (focusDate === date) focusButton = cell;
      cells.push(cell);
    }
    days.replaceChildren(...cells);
    focusButton?.focus({ preventScroll: true });
  }

  function changeMonth(offset) {
    const [year, number] = month.split("-").map(Number);
    month = new Date(Date.UTC(year, number - 1 + offset, 1)).toISOString().slice(0, 7);
    status.textContent = "";
    render();
  }

  function save(date, cell) {
    if (dates.has(date)) {
      status.textContent = "이미 추가된 날짜";
      return;
    }
    if (pending.has(date)) return;
    pending.add(date);
    cell.disabled = true;
    done.disabled = true;
    saves = saves.then(async () => {
      try {
        const data = await requestDates(date);
        dates = new Set(data.dates);
        today = data.today;
        if (month < today.slice(0, 7)) month = today.slice(0, 7);
        status.textContent = data.reply;
      } catch (error) {
        status.textContent = error.message;
      } finally {
        pending.delete(date);
        done.disabled = pending.size > 0;
        render(document.activeElement === cell ? date : undefined);
      }
    });
  }

  try {
    const data = await requestDates();
    today = data.today;
    month = today.slice(0, 7);
    dates = new Set(data.dates);
    status.textContent = "";
    next.addEventListener("click", () => changeMonth(1));
    previous.addEventListener("click", () => changeMonth(-1));
    render();
  } catch (error) {
    status.textContent = error.message;
  }
}
