#!/bin/sh
# 폰 재부팅 후 한 번: 폰을 맥에 USB로 꽂고 실행 → 폰의 무선 ADB(5555)를 켜고 폰이 자기 자신에게 연결한다.
# Orion 음악 제어(검색 결과 재생, 일시정지·다음 곡)에 필요. 끝나면 USB를 뽑아도 된다.
set -e
# 폰 주소는 .env.local의 ORION_PHONE (예: u0_a123@192.168.0.5)
[ -z "$ORION_PHONE" ] && [ -f "$(dirname "$0")/../.env.local" ] && ORION_PHONE=$(grep '^ORION_PHONE=' "$(dirname "$0")/../.env.local" | tail -1 | cut -d= -f2-)
PHONE="${ORION_PHONE:?.env.local에 ORION_PHONE=<termux 사용자>@<폰 IP> 를 넣어주세요}"
adb wait-for-usb-device
adb -d tcpip 5555
sleep 3
ssh -i "$HOME/.ssh/orion_phone" -p 8022 "$PHONE" 'adb connect 127.0.0.1:5555 >/dev/null; sleep 1; adb -s 127.0.0.1:5555 shell echo "✓ 폰 무선 ADB 연결됨"'
