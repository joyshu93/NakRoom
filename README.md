# 낙산연수원 빈방 알림

서울 시간 기준 오늘부터 다음 달 같은 날짜까지 **금·토·일 입실일**을 30분마다 확인합니다. 다음 달에 같은 날짜가 없으면 그 달 말일까지 확인합니다. **2026년 12월 31일**도 감시 범위에 들어오는 동안 포함합니다.

처음 확인한 빈방, 예약마감에서 예약가능으로 바뀐 객실, 잔여 수량이 늘어난 객실을 알립니다. 사이트가 표시하는 잔여 수량을 바탕으로 하므로 빈방이 생긴 원인은 확인할 수 없습니다. 처음 확인 이후 같은 수량이 유지되면 알림을 반복하지 않습니다.

## 실행

Chrome이 설치된 Mac에서 터미널로 프로젝트 폴더에 이동한 뒤 다음을 실행합니다.

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python monitor.py
```

프로그램이 연 Chrome 창에서 직접 로그인합니다. 로그인 직후 달력을 확인하고, 이후 30분 간격으로 확인합니다. 세션이 만료되면 다시 로그인하라는 알림이 표시됩니다. 프로그램과 Chrome 창이 열려 있어야 하며, Mac이 잠들면 감시가 일시 중단됩니다. 종료하려면 터미널에서 **Ctrl+C**를 누릅니다.

알림에는 날짜, 객실 유형과 잔여 수량이 표시됩니다. 터미널에도 같은 내용이 기록됩니다. 알림을 받으면 [예약 페이지](https://korailretail.ezwel.com/pc/lodgement/corporate-lodge/reservation/guest/1003?seasDivCd=1001&ldgPksnPlcyNo=1&ldgOrdAplNos=1&ldgClntRgmNo=2078&accmBrCd=11966)에서 직접 예약하세요.

- 한 번만 확인하려면 `.venv/bin/python monitor.py --once`
- 알림만 시험하려면 `.venv/bin/python monitor.py --test-notification`
- 간격을 바꾸려면 `.venv/bin/python monitor.py --interval 15`

## 텔레그램으로 받기

1. 텔레그램에서 공식 [@BotFather](https://t.me/BotFather)에게 `/newbot`을 보내 알림 전용 봇을 만듭니다.
2. 터미널에서 아래 명령을 실행합니다. BotFather가 발급한 토큰은 터미널의 입력 안내가 나오면 붙여넣고 **Enter**를 누릅니다. 붙여넣어도 화면에는 표시되지 않습니다.

   ```sh
   .venv/bin/python monitor.py --setup-telegram
   ```

3. 터미널에 표시된 봇 링크를 열고 텔레그램에서 **시작**을 누른 뒤, 터미널에 나온 `연결-…` 문구를 3분 안에 봇에게 보냅니다. 연결 완료 메시지가 오면 설정이 끝난 것입니다.
4. 같은 터미널에서 `.venv/bin/python monitor.py`를 실행합니다. 이미 감시를 실행 중이었다면 종료하고 다시 실행합니다. 이후 빈방과 재로그인 알림이 텔레그램 1:1 채팅에도 오며, 빈방 메시지에는 예약 링크가 포함됩니다.

봇 토큰과 채팅 ID는 맥의 `~/Library/Application Support/NaksanMonitor/telegram.json`에 현재 사용자만 읽고 쓸 수 있는 권한으로 저장됩니다. 토큰을 채팅이나 스크린샷에 공유하지 마세요. 연결을 다시 설정하려면 `--setup-telegram`을 다시 실행합니다.

### 여러 사람이 함께 받기

텔레그램에서 알림용 그룹을 만들고 함께 받을 사람과 봇을 추가합니다. 그런 다음 프로젝트 폴더에서 `.venv/bin/python monitor.py --setup-telegram-group`을 실행하고, 터미널에 표시된 `/connect@봇이름 …` 명령을 3분 안에 그룹으로 보냅니다. 이미 연결한 봇이 있으면 저장된 토큰을 사용합니다. 그룹에서 연결 완료 메시지를 확인한 후 감시 프로그램을 다시 실행하면, 텔레그램 알림 수신처가 그룹으로 바뀝니다. 개인 채팅으로 되돌리려면 `--setup-telegram`을 실행하세요.

### 그룹 없이 개인 수신자 추가

프로젝트 폴더에서 `.venv/bin/python monitor.py --add-telegram-recipient`를 실행합니다. 추가할 사람에게 터미널에 나온 **봇 링크와 일회용 연결 문구**를 전달합니다. 상대가 봇의 1:1 채팅에서 **시작**을 누르고 그 문구를 3분 안에 보내면 등록됩니다. 감시 프로그램을 다시 실행하면 기존 수신자와 새 수신자 모두 알림을 받습니다. 여러 명을 추가하려면 한 사람씩 반복합니다.

## PC를 끄고 클라우드에서 감시

Cloudflare Workers는 기본 15분 간격으로 매시 00·15·30·45분에 서울 Vercel 함수에 조회를 요청합니다. 한국 시간 06:00부터 다음 날 02:00 직전까지 조회합니다. Vercel의 브라우저가 이지웰에 접속해 예약 달력을 읽습니다. Cloudflare Durable Object에는 감시 설정, 암호화한 로그인 세션, 직전 객실 상태, 전송을 기다리는 알림을 저장합니다. 조회에 실패하거나 달력이 덜 로드되면 직전에 확인한 객실 상태를 유지합니다.

운영에 필요한 Vercel 프로젝트는 `deploy/vercel`, Worker는 `deploy/cloudflare`에 있습니다. Vercel Production에 `EZWEL_LOGIN_ID`, `EZWEL_PASSWORD`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `NAKROOM_SESSION_KEY`(32바이트 키의 16진수 값), `NAKROOM_CHECK_KEY`를 Secret으로 저장한 뒤 배포합니다. Worker에도 같은 `NAKROOM_CHECK_KEY`를 Secret으로 저장합니다. Vercel 프로젝트가 다르면 Worker의 `NAKROOM_VERCEL_ENDPOINT`를 해당 함수 주소로 설정합니다.

세션이 만료되면 정상 로그인 화면에서 다시 로그인합니다. 사이트가 로그인을 받지 않으면 계정에 연속 요청을 보내지 않도록 다음 자동 로그인 시도까지 24시간 기다립니다. 새벽 02:00부터 06:00 전까지 열렸다가 다시 마감된 객실은 놓칠 수 있습니다.

관리자와 초대받은 공동작업자는 같은 봇의 각자 1:1 채팅에서 명령을 보낼 수 있습니다. 관리자는 기존 기본 감시와 추가 날짜 알림을 받습니다. 공동작업자는 직접 추가한 날짜의 알림을 받습니다. Cloudflare는 모든 날짜를 합쳐 한 번의 달력 조회로 확인합니다.

- `/status`로 현재 간격, 본인의 추가 날짜, 최근 정상 조회 및 본인 알림 시각을 확인합니다. 같은 잔여 수량이면 다음 조회에서도 알림을 반복하지 않습니다.
- `/invite`로 공동작업자 한 명을 위한 24시간짜리 일회용 링크를 발급합니다. 링크를 받은 사람이 텔레그램에서 시작하면 등록됩니다. 새 링크를 발급하면 이전 미사용 링크는 만료됩니다. `/members`와 `/revoke 1`로 등록 번호를 확인하거나 해제할 수 있습니다.
- 관리자 명령 `/interval 30`은 매시 00분과 30분에 조회합니다. 60의 약수는 매시 00분에 맞추고, 그 외 간격은 오전 6시부터 같은 간격으로 조회합니다. 예상 CPU는 실측에 바탕을 둔 조회당 4.4초로 계산합니다. 30일 예상치가 무료 한도 4시간 이상이면 현재 설정을 유지하고 이유를 알려줍니다.
- `/add 2027-01-04 2027-01-08`처럼 날짜를 여러 개 추가할 수 있습니다. 이번 달과 다음 달 날짜를 조회하고, 이후 날짜는 해당 월이 범위에 들어올 때 자동으로 감시합니다.
- `/remove 2027-01-04`는 본인의 추가 목록에서만 날짜를 삭제합니다. 관리자 기본 감시 대상에 해당하는 금·토·일은 계속 조회합니다.

명령을 연결하려면 Vercel Production에 Worker 주소를 `NAKROOM_WORKER_URL`로 설정합니다. `TELEGRAM_CHAT_ID`에 등록한 개인 채팅이 관리자입니다. 배포 후 Vercel의 `/api/telegram`에 기존 `NAKROOM_CHECK_KEY`를 Bearer 인증으로 사용해 `PUT`을 보내 Telegram 웹훅을 연결합니다. Worker Cron Trigger는 매분 설정을 읽고, 실제 조회 시간이 된 경우에만 Vercel을 호출합니다.

## Linux 서버에서 자동 감시

상시 켜져 있는 Linux 서버에 Chrome과 Python을 설치하고, `~/NakRoom`에 프로젝트를 둡니다. 서버에서 최초 로그인과 재로그인을 할 때 Chrome 창을 열 수 있는 데스크톱 세션을 사용합니다. 설치와 감시는 같은 일반 사용자 계정에서 진행합니다.

1. 가상환경을 만들고 서버에서 텔레그램을 연결합니다.

   ```sh
   cd ~/NakRoom
   python3 -m venv .venv
   .venv/bin/python -m pip install -r requirements.txt
   .venv/bin/python monitor.py --data-dir "$HOME/.local/share/nakroom" --setup-telegram
   ```

   그룹 연결, 수신자 추가, 알림 시험 명령에도 같은 `--data-dir`을 붙입니다.

2. Chrome을 띄워 이지웰에 로그인한 다음 창 없이 같은 달력을 읽을 수 있는지 확인합니다. 두 명령에서 **확인 완료**가 표시되면 서비스를 등록할 수 있습니다.

   ```sh
   .venv/bin/python monitor.py --data-dir "$HOME/.local/share/nakroom" --once
   .venv/bin/python monitor.py --data-dir "$HOME/.local/share/nakroom" --headless --once
   ```

   예약 주소가 변경됐다면 확인 명령에 `--url '예약 페이지의 HTTPS 주소'`를 추가합니다. 서비스에도 같은 주소를 사용하려면 `~/.config/nakroom/environment` 파일에 `NAKROOM_RESERVATION_URL='예약 페이지의 HTTPS 주소'`를 저장합니다. 주소에는 개인 로그인 토큰을 포함하지 마세요.

3. `systemd` 서비스를 시작합니다. `enable-linger`를 설정하면 서버에서 로그아웃하거나 재부팅한 뒤에도 서비스가 실행됩니다.

   ```sh
   mkdir -p ~/.config/systemd/user
   cp deploy/nakroom.service ~/.config/systemd/user/
   sudo loginctl enable-linger "$USER"
   systemctl --user daemon-reload
   systemctl --user enable --now nakroom.service
   journalctl --user -u nakroom.service -f
   ```

서버의 기본 확인 간격은 5분이며, 각 확인의 시작 시간을 기준으로 다음 확인을 예약합니다. 확인에 5분이 넘게 걸리면 끝난 뒤 다음 확인을 시작합니다. 간격을 바꾸려면 `~/.config/nakroom/environment`에서 `NAKROOM_INTERVAL_MINUTES=10`처럼 분 단위로 설정하고 서비스를 재시작하세요.

서버는 Chrome 프로필, 객실 상태, 텔레그램 설정을 `~/.local/share/nakroom`에 저장합니다. 세션이 만료되면 텔레그램 알림이 옵니다. `systemctl --user stop nakroom.service`로 감시를 멈추고 2단계의 Chrome 창에서 다시 로그인한 뒤 `systemctl --user start nakroom.service`로 재개하세요.
