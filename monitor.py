import argparse
import calendar
import re
import subprocess
import sys
import time
from datetime import date, datetime, timedelta, timezone
from urllib.parse import urlsplit

if __package__:
    from . import telegram_alerts
else:
    import telegram_alerts

URL = (
    "https://korailretail.ezwel.com/pc/lodgement/corporate-lodge/reservation/guest/1003"
    "?seasDivCd=1001&ldgPksnPlcyNo=1&ldgOrdAplNos=1&ldgClntRgmNo=2078&accmBrCd=11966"
)
SEOUL = timezone(timedelta(hours=9))
SPECIAL_DATE = date(2026, 12, 31)
ROOM = re.compile(r"(.+?)\s*[:：]\s*(\d+)")
READ_CALENDAR = """
const month = [...document.querySelectorAll('.calendar-header .date-display span')];
const table = document.querySelector('.tbl-calendar');
if (month.length !== 2 || !table || !table.getClientRects().length) return null;
return {
    year: Number(month[0].textContent), month: Number(month[1].textContent),
    cells: [...table.querySelectorAll('tbody td')].map(cell => ({
        day: Number(cell.querySelector('.day > span')?.textContent),
        padding: cell.classList.contains('pass'),
        placeholder: cell.querySelector('.day > em')?.textContent.trim(),
        rooms: [...cell.querySelectorAll('.preview li')].map(room => [
            room.querySelector('span')?.textContent.trim(),
            room.querySelector('em')?.textContent.trim()
        ])
    }))
};
"""


class LoginRequired(Exception):
    pass


def next_month(day):
    year, month = (day.year + 1, 1) if day.month == 12 else (day.year, day.month + 1)
    return date(year, month, min(day.day, calendar.monthrange(year, month)[1]))


def target_dates(today):
    end = next_month(today)
    return [
        day for offset in range((end - today).days + 1)
        if (day := today + timedelta(days=offset)).weekday() >= 4 or day == SPECIAL_DATE
    ]


def read_month(snapshot, year, month, days):
    if not snapshot or (snapshot["year"], snapshot["month"]) != (year, month):
        return None
    first_weekday, count = calendar.monthrange(year, month)
    start = (first_weekday + 1) % 7
    cells = snapshot["cells"][start:start + count]
    if [cell["day"] for cell in cells] != list(range(1, count + 1)):
        return None

    availability = {}
    for day in days:
        cell = cells[day.day - 1]
        if not cell["rooms"] and not cell["padding"]:
            if cell.get("placeholder") not in {"휴관일", "예약마감"}:
                return None
        for label, status in cell["rooms"]:
            match = ROOM.fullmatch(label or "")
            if not match or status not in {"예약가능", "예약마감"}:
                return None
            room, count_text = match.groups()
            count = int(count_text)
            if status == "예약가능" and count == 0:
                return None
            availability[(day, room.strip())] = count if status == "예약가능" else 0
    return availability


def scan(driver, wait, today):
    from selenium.webdriver.common.by import By

    dates = target_dates(today)
    end = next_month(today)
    months = [(today.year, today.month)]
    if (end.year, end.month) != months[0]:
        months.append((end.year, end.month))

    def snapshot(browser):
        if "/auth/login" in urlsplit(browser.current_url).path:
            raise LoginRequired
        return browser.execute_script(READ_CALENDAR)

    result = {}
    for index, (year, month) in enumerate(months):
        if index:
            driver.find_element(By.CSS_SELECTOR, ".calendar-header .btn-next").click()
        days = [day for day in dates if (day.year, day.month) == (year, month)]

        def loaded(browser):
            availability = read_month(snapshot(browser), year, month, days)
            # A loaded month can have no room lists on any monitored day.
            return (availability,) if availability is not None else False

        result.update(wait.until(loaded)[0])
    return result


def changes(previous, current):
    for key, count in sorted(current.items()):
        old = previous.get(key, 0)
        if count > old:
            label = "빈방 확인" if key not in previous else (
                "예약 가능으로 변경" if old == 0 else "잔여 객실 증가"
            )
            day, room = key
            weekday = "월화수목금토일"[day.weekday()]
            yield key, f"{day:%m/%d}({weekday}) {room} {count}개 · {label}"


def notify(title, message, telegram=None, telegram_suffix=""):
    print(f"{title}\n{message}", flush=True)
    if sys.platform == "darwin":
        result = subprocess.run(
            ["/usr/bin/osascript", "-e",
             'on run argv\n display notification (item 2 of argv) with title (item 1 of argv)\n end run',
             title, message],
            check=False,
        )
        if result.returncode:
            print("macOS 알림을 표시하지 못했습니다. 터미널에서 확인하세요.", flush=True)

    if telegram:
        try:
            telegram.send(f"{title}\n{message}{telegram_suffix}")
        except telegram_alerts.TelegramError as error:
            print(f"텔레그램 전송 실패 · {error}", flush=True)
            return False
    return True


def main():
    parser = argparse.ArgumentParser(description="낙산연수원 빈방 감시")
    parser.add_argument("--interval", type=int, default=30, help="확인 간격 (분, 기본 30)")
    parser.add_argument("--once", action="store_true", help="로그인 후 한 번만 확인")
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--test-notification", action="store_true", help="알림만 시험")
    modes.add_argument("--setup-telegram", action="store_true", help="텔레그램 봇 연결")
    modes.add_argument("--setup-telegram-group", action="store_true", help="텔레그램 그룹에 봇 연결")
    modes.add_argument("--add-telegram-recipient", action="store_true", help="텔레그램 개인 수신자 추가")
    args = parser.parse_args()
    if args.interval < 1:
        parser.error("확인 간격은 1분 이상이어야 합니다.")
    try:
        if args.setup_telegram or args.setup_telegram_group or args.add_telegram_recipient:
            telegram_alerts.setup(group=args.setup_telegram_group, add_recipient=args.add_telegram_recipient)
            return 0
        telegram = telegram_alerts.load()
    except telegram_alerts.TelegramError as error:
        print(error, file=sys.stderr)
        return 1
    except (KeyboardInterrupt, EOFError):
        print("\n텔레그램 연결을 종료합니다.")
        return 1

    if args.test_notification:
        return 0 if notify("낙산연수원 알림 시험", "이 메시지가 보이면 알림이 작동합니다.", telegram) else 1

    from selenium import webdriver
    from selenium.common.exceptions import InvalidSessionIdException, NoSuchWindowException, WebDriverException
    from selenium.webdriver.support.ui import WebDriverWait

    options = webdriver.ChromeOptions()
    options.add_experimental_option("prefs", {
        "credentials_enable_service": False, "profile.password_manager_enabled": False
    })
    driver = webdriver.Chrome(options=options)
    driver.set_page_load_timeout(45)
    wait = WebDriverWait(driver, 20)
    previous = {}
    try:
        while True:
            try:
                driver.get(URL)
                today = datetime.now(SEOUL).date()
                try:
                    current = scan(driver, wait, today)
                except LoginRequired:
                    notify("낙산연수원 로그인 필요", "감시용 Chrome 창에서 직접 로그인해 주세요.", telegram)
                    # Leave the login page alone while the user types.
                    while urlsplit(driver.current_url).path != urlsplit(URL).path:
                        time.sleep(2)
                    continue

                failed = set()
                for key, message in changes(previous, current):
                    if not notify("낙산연수원 빈방", message, telegram, f"\n예약 페이지 {URL}"):
                        failed.add(key)
                previous = {key: count for key, count in previous.items() if key[0] >= today}
                previous.update((key, count) for key, count in current.items() if key not in failed)
                print(
                    f"{datetime.now(SEOUL):%m/%d %H:%M} 확인 완료 · "
                    f"예약 가능 객실 유형 {sum(count > 0 for count in current.values())}건",
                    flush=True,
                )
                if args.once:
                    return 1 if failed else 0
            except (InvalidSessionIdException, NoSuchWindowException):
                print("감시용 Chrome 창이 닫혀 감시를 종료합니다.", flush=True)
                return 1
            except WebDriverException as error:
                print(f"달력 확인 실패 ({type(error).__name__}).", flush=True)
                if args.once:
                    return 1

            time.sleep(args.interval * 60)
    except KeyboardInterrupt:
        print("\n감시를 종료합니다.")
        return 0
    finally:
        driver.quit()


if __name__ == "__main__":
    sys.exit(main())
