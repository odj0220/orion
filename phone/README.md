# 폰 음성 단말 (Android + Termux)

맥이 "두뇌"이고, 폰은 **귀와 입** 역할만 한다. 폰은 계속 듣다가 말 한 마디씩 잘라서 맥의 Orion으로 보낸다. 대답은 맥에서 받은 목소리로 읽는다. 폰에서 LLM은 돌리지 않는다.

> 집마다 다른 값(맥 IP, 폰 IP, Termux 사용자)은 이 문서에 적지 않는다. 폰의 `~/orion/orion.env`와 맥의 `.env.local`에 둔다.

## 준비물

- 안드로이드폰 (테스트한 환경: Android 9, RAM 4GB). 충전기에 상시 연결해 둔다.
- 맥과 **같은 와이파이**. 2.4GHz 쪽이 벽을 잘 통과해서 더 안정적이었다.
- 스피커 (선택): 블루투스나 AUX로 연결한다. 폰 소리가 그대로 나간다.

## 1. 앱 설치

Play 스토어판 Termux는 업데이트가 끊겼으므로 **GitHub나 F-Droid의 APK**를 쓴다. 세 앱 모두 같은 곳에서 받아야 서명이 맞는다.

| 앱 | 용도 |
|---|---|
| Termux | 리눅스 터미널 |
| Termux:API | 마이크, 볼륨, 삼성 TTS 같은 폰 기능 사용 |
| Termux:Boot | 폰이 켜지면 Orion 자동 실행 (설치 후 **한 번 열어줘야** 동작) |

맥에 USB로 꽂아서 설치하면 편하다: `adb install <apk>`

## 2. Termux 패키지

```sh
pkg update
pkg install python pulseaudio sox termux-api openssh android-tools curl
```

- `pulseaudio` + `sox`: 마이크를 계속 듣고(`parec`) 소리를 재생(`play`)
- `termux-api`: 음량(`termux-volume`), 삼성 TTS(`termux-tts-speak`)
- `openssh`: 맥에서 SSH로 접속해 관리 (포트 8022)
- `android-tools`: 폰이 자기 자신에게 무선 ADB로 붙어 유튜브 뮤직 제어

## 3. 맥에서 SSH로 접속하기

폰에서 직접 명령을 치기 번거로우므로, 처음에만 키를 등록해 두고 이후 작업은 맥에서 한다.

```sh
# 맥
ssh-keygen -t ed25519 -N '' -f ~/.ssh/orion_phone
adb push ~/.ssh/orion_phone.pub /sdcard/Download/

# 폰 (Termux)
mkdir -p ~/.ssh && chmod 700 ~/.ssh
cat /sdcard/Download/orion_phone.pub >> ~/.ssh/authorized_keys
chmod 600 ~/.ssh/authorized_keys
sshd
whoami   # u0_a### 형태의 사용자 이름 → 맥 .env.local의 ORION_PHONE=<사용자>@<폰 IP>
```

접속: `ssh -i ~/.ssh/orion_phone -p 8022 <사용자>@<폰 IP>`

## 4. Orion 파일 올리기

```sh
# 맥 (저장소 루트에서)
scp -i ~/.ssh/orion_phone -P 8022 phone/orion_listen.py <사용자>@<폰 IP>:orion/
scp -i ~/.ssh/orion_phone -P 8022 phone/termux-boot/start-orion <사용자>@<폰 IP>:.termux/boot/

# 폰
mkdir -p ~/orion ~/.termux/boot
chmod +x ~/.termux/boot/start-orion
echo "ORION_URL=http://<맥 IP>:3000" > ~/orion/orion.env
sh ~/.termux/boot/start-orion      # 지금 바로 시작
```

## 5. 폰 설정 (한 번만)

- **마이크 권한**: Termux:API에 허용. 처음 녹음할 때 뜨는 팝업에서 허용하면 된다.
- **배터리 최적화 해제**: Termux, Termux:API, Termux:Boot 세 앱 모두. 안 하면 화면이 꺼진 뒤 몇 분 지나 멈춘다.
- **wake lock**: 시작 스크립트가 `termux-wake-lock`을 실행한다. Termux 알림에 "wake lock held"가 보이면 된다.
- **충전 중 화면 켜짐 유지** (선택, USB 연결 상태에서 맥으로 설정):
  `adb shell settings put global stay_on_while_plugged_in 7`
- **애니메이션 끄기** (음악 버튼 누르기를 빠르게):
  개발자 옵션 → 창/전환/애니메이터 배율을 모두 끄기

## 6. 음악 제어용 무선 ADB (재부팅할 때마다)

유튜브 뮤직에서 "재생" 버튼을 누르고 일시정지·다음 곡을 보내려면, 폰이 자기 자신에게 ADB로 붙어 있어야 한다. 폰을 재부팅하면 이 설정이 풀린다.

1. 폰을 맥에 USB로 꽂는다 (개발자 옵션 → USB 디버깅 켜기)
2. 맥에서 `scripts/phone-adb-wifi.sh` 실행 (`.env.local`의 `ORION_PHONE` 사용)
3. 폰에 뜨는 "USB 디버깅 허용"에서 **항상 허용**을 체크하고 허용
4. USB를 뽑아도 된다

유튜브 뮤직 앱은 소유자 계정으로 로그인해 둔다.

## 폰에 생기는 파일

| 경로 | 내용 | 저장소에 있나 |
|---|---|---|
| `~/orion/orion_listen.py` | 상시 듣기 프로그램 | ✅ `phone/orion_listen.py` |
| `~/.termux/boot/start-orion` | 부팅 시 자동 실행 | ✅ `phone/termux-boot/start-orion` |
| `~/orion/orion.env` | `ORION_URL=http://<맥 IP>:3000` | ❌ 집마다 다름 |
| `~/orion/listen.log` | 실행 기록 (재시작할 때 최근 1000줄만 남김) | ❌ |
| `~/.orion_voice_volume` | Orion 목소리 음량 (1~15, 기본 12). "목소리 키워줘"로 바뀜 | ❌ |
| `~/.orion_sounds/*.wav` | 띠링/띵/알림 소리. 없으면 자동으로 만든다 | ❌ |
| `~/.ssh/authorized_keys` | 맥 SSH 공개키 | ❌ |

## 동작 요약

- **호출**: "오리온" 한 마디에만 반응한다.
  - 조용할 때: 앞뒤로 0.7초 이상 끊긴 짧은 말 (배경 소리의 3배, 최소 90 이상을 말로 본다)
  - 주변이 시끄러울 때: 최근 3초 주변 소리보다 1.6배 이상 큰 짧은 소리
  - 음악이 나올 때: 3초 구간을 1.5초마다 보내 문장 어디서든 확인
- 띠링 → 명령 녹음(최대 6초 기다림) → 띵 → 대답
- 대답은 맥의 `/api/tts`(목소리 복제)를 문장마다 받아 재생한다. 실패하면 삼성 TTS로 읽는다 (`ORION_TTS=samsung`이면 항상 삼성 TTS).
- 20초마다 `/api/reminders/due`를 확인해 알림을 말한다.
- 와이파이 절전으로 응답이 늦어지지 않도록, 0.2초마다 맥에 작은 UDP 패킷을 보낸다.

## 자주 하는 일

```sh
# 맥에서: 폰 코드 수정 후 반영
scp -i ~/.ssh/orion_phone -P 8022 phone/orion_listen.py <사용자>@<폰 IP>:orion/
ssh -i ~/.ssh/orion_phone -p 8022 <사용자>@<폰 IP> 'sh ~/.termux/boot/start-orion'

# 로그 보기
ssh -i ~/.ssh/orion_phone -p 8022 <사용자>@<폰 IP> 'tail -f ~/orion/listen.log'

# 음량/무시된 말까지 자세히 (폰에서 직접 실행)
python ~/orion/orion_listen.py --debug
```

## 문제 해결

| 증상 | 확인할 것 |
|---|---|
| 아무 반응이 없음 | `listen.log`에 "듣는 중"이 있는지, `orion.env`의 맥 IP가 맞는지, 맥에서 Orion이 켜져 있는지 (`curl http://<맥 IP>:3000`) |
| 몇 분 뒤 멈춤 | 배터리 최적화 해제, wake lock |
| SSH 접속이 안 됨 | 폰 IP가 바뀌지 않았는지 (공유기에서 맥·폰 IP를 고정 예약해 두면 좋다), `sshd` 실행 여부 |
| 음악 "재생"이 안 눌림 | 재부팅 뒤 무선 ADB를 다시 연결했는지 (6번) |
| 대답이 삼성 TTS 목소리로 나옴 | 맥의 TTS 서버 상태 (`launchctl list \| grep com.orion.tts`) |
| 마이크 소리가 안 들어옴 | Termux:API 마이크 권한, `pulseaudio --check` |

## 예전 파일

- `orion_voice.py`: 상시 듣기 이전에 쓰던 버전. Enter를 눌러 녹음하고 보내는 테스트용이다.
