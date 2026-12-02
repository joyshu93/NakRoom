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
