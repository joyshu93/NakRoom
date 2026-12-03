import calendar
import os
import sys
import unittest
from contextlib import redirect_stdout
from datetime import date, datetime
from io import StringIO
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock, call, patch

from selenium import webdriver

import monitor


def calendar_snapshot(year, month, days):
    first_weekday, count = calendar.monthrange(year, month)
    cells = [{"day": 0}] * ((first_weekday + 1) % 7)
    for day in range(1, count + 1):
        cell = {"day": day, "padding": False, "rooms": [], "placeholder": "예약마감"}
        cell.update(days.get(day, {}))
        cells.append(cell)
    return {"year": year, "month": month, "cells": cells}


class ReopenAlertTest(unittest.TestCase):
    def test_same_count_reopen_alerts_only_for_the_closed_date(self):
        today = datetime(2026, 12, 2, tzinfo=monitor.SEOUL)
        room = {"rooms": [("일반실 : 2", "예약가능")], "placeholder": None}
        december = calendar_snapshot(2026, 12, {6: room})
        available = calendar_snapshot(2027, 1, {1: room, 2: room})
        missing = calendar_snapshot(2027, 1, {1: {"padding": True, "placeholder": None}, 2: room})

        for status in ("예약마감", "휴관일"):
            with self.subTest(status=status):
                closed = calendar_snapshot(2027, 1, {1: {"placeholder": status}, 2: room})
                browser = Mock(current_url=monitor.URL)
                browser.execute_script.side_effect = [
                    december, available,
                    december, missing,
                    december, available,
                    december, closed,
                    december, available,
                    KeyboardInterrupt,
                ]
                alerts = []

                def record_alert(_title, message, *_args):
                    alerts.append((browser.get.call_count, message))
                    return True

                with (
                    patch.object(sys, "argv", ["monitor.py"]),
                    patch.object(webdriver, "Chrome", return_value=browser),
                    patch.object(monitor, "datetime") as clock,
                    patch.object(monitor.telegram_alerts, "load", return_value=None),
                    patch.object(monitor, "notify", record_alert),
                    patch.object(monitor.time, "sleep"),
                    redirect_stdout(StringIO()),
                ):
                    clock.now.return_value = today
                    self.assertEqual(monitor.main(), 0)

                self.assertEqual(
                    alerts,
                    [
                        (1, "01/01(금) 일반실 2개 · 빈방 확인"),
                        (1, "01/02(토) 일반실 2개 · 빈방 확인"),
                        (5, "01/01(금) 일반실 2개 · 예약 가능으로 변경"),
                    ],
                )


class ServerMonitorTest(unittest.TestCase):
    def test_five_minute_interval_is_measured_from_scan_start(self):
        browser = Mock()
        browser.get.side_effect = [None, None, KeyboardInterrupt]
        with (
            patch.object(sys, "argv", ["monitor.py", "--headless", "--interval", "5"]),
            patch.object(webdriver, "Chrome", return_value=browser),
            patch.object(monitor.telegram_alerts, "load", return_value=None),
            patch.object(monitor, "scan", return_value=({}, set())),
            patch.object(monitor.time, "monotonic", side_effect=[0, 8, 300, 620, 620]),
            patch.object(monitor.time, "sleep") as sleep,
            redirect_stdout(StringIO()),
        ):
            self.assertEqual(monitor.main(), 0)

        self.assertEqual(sleep.call_args_list, [call(292), call(0)])

    def test_restarts_reuse_profile_and_previous_availability(self):
        today = datetime(2026, 12, 2, tzinfo=monitor.SEOUL)
        day = date(2026, 12, 4)
        available = {(day, "일반실"): 2}
        url = "https://example.com/reservation"

        with (
            TemporaryDirectory() as directory,
            patch.dict(os.environ, {"NAKROOM_RESERVATION_URL": url}),
            patch.object(webdriver, "Chrome") as chrome,
            patch.object(monitor, "datetime") as clock,
            patch.object(monitor, "scan", side_effect=[
                (available, set()), (available, set()), ({}, {day}), (available, set()),
            ]),
            patch.object(monitor.telegram_alerts, "load") as load_telegram,
            patch.object(monitor, "notify", return_value=True) as notify,
            redirect_stdout(StringIO()),
        ):
            clock.now.return_value = today
            data_dir = Path(directory)
            argv = ["monitor.py", "--once", "--data-dir", directory]
            with patch.object(sys, "argv", argv):
                self.assertEqual(monitor.main(), 0)
            with patch.object(sys, "argv", [*argv, "--headless"]):
                for _ in range(3):
                    self.assertEqual(monitor.main(), 0)

            self.assertTrue((data_dir / "availability.sqlite3").is_file())
            load_telegram.assert_called_with(data_dir / "telegram.json")
            chrome.return_value.get.assert_called_with(url)
            profile_argument = f"--user-data-dir={data_dir / 'chrome'}"
            self.assertEqual(chrome.call_args_list[0].kwargs["options"].arguments, [profile_argument])
            for start in chrome.call_args_list[1:]:
                self.assertEqual(
                    start.kwargs["options"].arguments,
                    ["--headless", profile_argument],
                )
            self.assertEqual(
                [call.args[1] for call in notify.call_args_list],
                ["12/04(금) 일반실 2개 · 빈방 확인", "12/04(금) 일반실 2개 · 예약 가능으로 변경"],
            )
            self.assertEqual(notify.call_args.args[3], f"\n예약 페이지 {url}")

    def test_headless_login_required_exits_once_or_waits_for_next_scan(self):
        for flags, expected_status, sleep_count in ((["--once"], 1, 0), ([], 0, 2)):
            with self.subTest(flags=flags):
                browser = Mock(current_url="https://example.com/auth/login")
                browser.get.side_effect = [None, None, KeyboardInterrupt]
                with (
                    patch.object(sys, "argv", ["monitor.py", "--headless", *flags]),
                    patch.object(webdriver, "Chrome", return_value=browser),
                    patch.object(monitor.telegram_alerts, "load", return_value=None),
                    patch.object(monitor, "notify", return_value=True) as notify,
                    patch.object(monitor.time, "sleep") as sleep,
                    redirect_stdout(StringIO()),
                ):
                    self.assertEqual(monitor.main(), expected_status)

                self.assertEqual(notify.call_count, 1)
                self.assertEqual(notify.call_args.args[0], "낙산연수원 로그인 필요")
                self.assertEqual(sleep.call_count, sleep_count)
                browser.quit.assert_called_once_with()
