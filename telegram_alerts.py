import getpass
import json
import os
import re
import secrets
import tempfile
import time
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

CONFIG = Path.home() / "Library" / "Application Support" / "NaksanMonitor" / "telegram.json"
TOKEN = re.compile(r"[0-9]+:[A-Za-z0-9_-]+")


class TelegramError(Exception):
    pass


def request(token, method, payload=None):
    query = Request(
        f"https://api.telegram.org/bot{token}/{method}",
        data=json.dumps(payload or {}).encode(),
        headers={"Content-Type": "application/json"},
    )
    try:
        with urlopen(query, timeout=15) as response:
            result = json.load(response)
    except HTTPError as error:
        status = error.code
        error.close()
        raise TelegramError(f"텔레그램 API 오류 (HTTP {status})") from None
    except (URLError, OSError, ValueError):
        raise TelegramError("텔레그램에 연결할 수 없거나 응답을 읽을 수 없습니다.") from None
    if not result.get("ok"):
        raise TelegramError("텔레그램이 요청을 처리하지 못했습니다.")
    return result["result"]


class TelegramAlerts:
    def __init__(self, token, chat_ids):
        if (
            not isinstance(token, str) or not TOKEN.fullmatch(token)
            or not isinstance(chat_ids, (list, tuple)) or not chat_ids
            or any(type(chat_id) is not int or chat_id == 0 for chat_id in chat_ids)
        ):
            raise TelegramError("텔레그램 설정이 올바르지 않습니다. --setup-telegram으로 다시 연결하세요.")
        self.token = token
        self.chat_ids = tuple(dict.fromkeys(chat_ids))

    def send(self, message):
        failures = []
        for chat_id in self.chat_ids:
            try:
                request(self.token, "sendMessage", {
                    "chat_id": chat_id,
                    "text": message,
                    "link_preview_options": {"is_disabled": True},
                })
            except TelegramError as error:
                failures.append(error)
        if failures:
            raise TelegramError(f"{len(failures)}명에게 전송하지 못했습니다. {failures[0]}")


def load(config=None):
    config = CONFIG if config is None else config
    try:
        settings = json.loads(config.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return None
    except (OSError, ValueError):
        raise TelegramError("텔레그램 설정을 읽을 수 없습니다. --setup-telegram으로 다시 연결하세요.") from None
    if not isinstance(settings, dict):
        raise TelegramError("텔레그램 설정이 올바르지 않습니다. --setup-telegram으로 다시 연결하세요.")
    return TelegramAlerts(settings.get("token"), settings.get("chat_ids", [settings.get("chat_id")]))


def setup(group=False, add_recipient=False, config=None):
    existing = load(config) if group or add_recipient else None
    if add_recipient and not existing:
        raise TelegramError("먼저 --setup-telegram으로 본인의 개인 채팅을 연결하세요.")
    token = existing.token if existing else getpass.getpass(
        "BotFather에서 받은 토큰을 붙여넣고 Enter (화면에 표시되지 않음) "
    ).strip()
    if not TOKEN.fullmatch(token):
        raise TelegramError("봇 토큰 형식을 확인하세요.")
    bot = request(token, "getMe")
    code = f"연결-{secrets.token_hex(8)}"
    username = bot["username"]
    if group:
        if bot.get("can_join_groups") is False:
            raise TelegramError("BotFather에서 이 봇의 그룹 참여를 허용한 뒤 다시 실행하세요.")
        code = f"/connect@{username} {code}"
        chat_types = {"group", "supergroup"}
        print(f"알림을 받을 그룹에 @{username} 봇을 추가하고 그룹 채팅에 아래 명령을 보내세요.")
    elif add_recipient:
        chat_types = {"private"}
        print(f"추가할 사람에게 https://t.me/{username} 링크와 아래 연결 문구를 전달하세요.")
        print("상대방이 봇 채팅에서 시작을 누르고 연결 문구를 보내면 등록됩니다.")
    else:
        chat_types = {"private"}
        print(f"https://t.me/{username} 의 1:1 채팅을 열어 시작을 누른 뒤 아래 문구를 보내세요.")
    print(code, flush=True)
    deadline = time.monotonic() + 180
    offset = 0
    while time.monotonic() < deadline:
        updates = request(token, "getUpdates", {"offset": offset, "timeout": 8, "allowed_updates": ["message"]})
        for update in updates:
            offset = update["update_id"] + 1
            message = update.get("message", {})
            chat = message.get("chat", {})
            if chat.get("type") in chat_types and message.get("text") == code:
                recipient = TelegramAlerts(token, [chat["id"]])
                recipient.send("낙산연수원 알림 연결이 완료되었습니다.")
                chat_ids = (*existing.chat_ids, chat["id"]) if add_recipient else recipient.chat_ids
                save(TelegramAlerts(token, chat_ids), config)
                print("텔레그램 연결 완료. 봇 채팅에서 시험 메시지를 확인하세요.")
                return
    raise TelegramError("3분 안에 연결 문구를 받지 못했습니다. 명령을 다시 실행하세요.")


def save(alerts, config=None):
    config = CONFIG if config is None else config
    temporary = None
    try:
        config.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(mode="w", dir=config.parent, delete=False) as output:
            temporary = Path(output.name)
            json.dump({"token": alerts.token, "chat_ids": alerts.chat_ids}, output)
        os.replace(temporary, config)
        temporary = None
    except OSError:
        raise TelegramError("텔레그램 설정을 저장하지 못했습니다.") from None
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)
