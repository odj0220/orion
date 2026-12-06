# Orion

로컬 LLM으로 돌아가는 개인 AI 비서. 소유자 개인용으로, 집 안 네트워크에서만 동작합니다.

개인 정보(집 위치, 와이파이, 방 이름, 가족, 기기 주소)는 저장소가 공개라 여기에 쓰지 않는다 → `CLAUDE.local.md`(git 제외)와 `.env.local`.

## 핵심 원칙

- **API 토큰을 쓰지 않는다.** Claude/OpenAI 등 유료 API 키 기반 설계는 제안하지 않는다. LLM은 Ollama(로컬)로만 호출한다. 클라우드 서버도 쓰지 않는다.
- 예외: **스마트홈(삼성 SmartThings)** 은 기기 조작이 삼성 클라우드를 거칠 수밖에 없으므로 SmartThings API 호출만 허용한다 (소유자 결정, 2026-12-04). 날씨도 예외로 **Open-Meteo**(무료, 키 없음, 좌표만 전송)를 허용한다. 검색도 예외로 **Gemini API(구글 검색 그라운딩)** 를 허용한다 — 최신 정보가 필요하거나 로컬 모델이 모를 때만, 질문과 최근 대화 몇 마디만 보낸다 (소유자 결정, 2026-12-04). 위치 타임라인도 예외로 **GCP(Cloud Run + Firestore, 서울 리전)** 에 원본을 쌓는다 — 다른 곳에서도 쓰려고 (소유자 결정, 2026-12-05). 장소 이름은 **카카오 로컬 API**(좌표만 전송), 한국 밖 좌표는 **OpenStreetMap Nominatim**(무료, 초당 1건, 좌표만 전송). 며칠씩 한곳에 머문 기록도 있는 그대로 둔다 (실제로 그런 날이 있음 — 소유자). 평소 대화는 여전히 Ollama. LLM·음성 처리는 여전히 로컬.
- 한국어 응답 품질이 중요하다 (모델 선택 시 Qwen, EXAONE 계열 등 고려).

## 구성

- **맥 (두뇌)**: MacBook, Apple M1 Max, RAM 32GB. Ollama(LLM) + Whisper(STT) + Qwen3-TTS(본인 목소리 TTS) + Next.js 서버를 모두 여기서 돌린다. 전원 연결 + 잠자기 방지 상태로 상시 가동 (외부 모니터 클램쉘 모드 사용 — 이때 내장 마이크는 꺼진다).
- **안드로이드폰 (음성 단말)**: 갤럭시 S8+ (Android 9, RAM 4GB). Termux에서 상시 듣기(pulseaudio + 에너지 VAD) → 말 한 마디씩 맥으로 전송 → "오리온"만 부르면 띠링 → 명령 녹음 → 답변 문장마다 맥의 `/api/tts`에서 본인 목소리 PCM을 받아 `play`로 재생 (실패 시 삼성 TTS로 대체, `ORION_TTS=samsung`이면 항상 삼성 TTS). 호출어 판별도 맥의 Whisper가 한다. 폰에서 LLM은 돌리지 않는다.
- **음악**: 폰의 유튜브 뮤직 앱(소유자 계정, 프리미엄)으로 재생. 맥이 "○○ 틀어줘"를 판별(`src/lib/music/command.ts`, LLM 없이 정규식) → 폰이 검색 인텐트로 앱을 열고, 화면 캡처에서 흰 "재생" 버튼을 찾아 누른다. 일시정지·다음 곡·호출 중 잠깐 멈춤은 `media dispatch`. 이를 위해 폰이 **자기 자신에게 무선 ADB**(`127.0.0.1:5555`)로 붙는다 — 폰 재부팅 후엔 USB를 맥에 꽂고 `scripts/phone-adb-wifi.sh` 한 번 실행. 비공식 검색 라이브러리(ytmusicapi)는 비로그인 검색 결과가 엉망이라 쓰지 않는다. 웹 채팅에선 유튜브 뮤직 링크 버튼으로 대답한다.
- **스마트홈**: 삼성 SmartThings API (`src/lib/smarthome/`). 보일러·에어컨(방별)·커튼(switch on=열림)·세탁기/건조기/식기세척기 상태. LLM은 기기 종류·방·동작만 JSON으로, 기기 선택·온도 범위·대답 문장은 코드. **엘리베이터·인덕션은 조작하지 않는다** (소유자 요청/안전). 토큰 `SMARTTHINGS_TOKEN`(.env.local, 바꾸면 install-autostart 재실행). 1시간마다 연결 확인, 만료되면 폰이 알림으로 말한다. 개인 토큰은 실제로 24시간 만에 만료된다. OAuth 자동 갱신 코드(`oauth.ts`, `scripts/smartthings-oauth.ts`)는 만들어 뒀지만, 개인 삼성 계정은 OAuth 앱 등록(apps:create)이 403으로 막혀 있어 아직 못 쓴다 (2026-12-06, CLI 2.1.3·API 모두). 당분간 개인 토큰을 하루마다 갈아 끼운다 (소유자 결정). 삼성이 풀면 앱 등록 → `.env.local`에 SMARTTHINGS_CLIENT_ID/SECRET → 로그인 스크립트.
- **날씨**: `src/lib/weather/weather.ts` — 지역을 말하지 않으면 무조건 집(`WEATHER_LAT/LON/PLACE`, .env.local) 기준. 질문 해석은 로컬 모델 JSON(지역·대략의 때·묻는 것), 요일·날짜("화요일", "다음 주 수요일", "12월 10일", "글피", "모레")는 코드가 계산(모델이 자주 틀림), 특정한 날인데 못 찾으면 되묻는다. 주요 도시는 좌표 표, 표에 없는 국내 지역은 카카오 주소 검색(지역 이름만 전송). `WEATHER_PARSER=rules`면 예전 낱말 규칙. 비교: `scripts/compare-weather-parser.ts`(규칙 16/18, 모델 18/18). 대답 문장은 코드가 만든다.
- **카카오미니**: 폰의 소리를 AUX/블루투스로 내보내는 스피커로만 쓴다 (마이크는 사용 불가).
- 폰과 맥은 같은 집 와이파이로 통신한다. 폰 → 맥 `ORION_URL` (폰의 `~/orion/orion.env`).

## 모델

- 기본: `exaone3.5:7.8b` (약 40 tok/s, 한국어 자연스러움). 비교용 `qwen3:14b` 보유 (약 22 tok/s).
- 모델 출력에 마크다운·이모지·외국 문자가 섞이므로 TTS 전에 제거한다 (`src/lib/voice/sentences.ts`).
- TTS: `mlx-community/Qwen3-TTS-12Hz-0.6B-Base-bf16` (mlx-audio, venv `~/.cache/orion/tts-venv`). 지금 쓰는 목소리 `~/.cache/orion/voice/ref.wav` + 실제로 말한 문장 `ref.txt` 저장된 목소리는 `~/.cache/orion/voice/voices/<이름>/` — 바꾸려면 해당 폴더의 ref.wav·ref.txt를 복사하고 `launchctl kickstart -k gui/$(id -u)/com.orion.tts`. 녹음은 본인 동의 하에 직접 읽은 것만. 첫 소리 ~0.35초.

## 스택

- Next.js 16 (App Router, `src/` 디렉토리) + TypeScript + Tailwind
- Ollama: `OLLAMA_HOST` (기본 `http://localhost:11434`), `OLLAMA_MODEL`
- SQLite: 대화 기록 / 장기 기억 (`node:sqlite` 내장, `DATABASE_PATH`, 기본 `~/Library/Application Support/Orion/orion.db`)
- 환경변수 템플릿은 `.env.example`, 실제 값은 `.env.local` (git 제외)

## 디렉토리

- `src/app/api/chat/` — 채팅 API (Ollama 호출, 스트리밍)
- `src/components/chat/` — 채팅 UI
- `src/lib/llm/` — Ollama 클라이언트
- `src/lib/db/` — SQLite 연결 / 스키마
- `src/lib/memory/` — 대화 기록·장기 기억 로직
- `src/lib/reminders/` — 알림: 의도 판별(LLM은 JSON만, 날짜·요일 계산과 대답 문장은 코드), 저장, 시간 계산. 폰이 20초마다 `/api/reminders/due`를 확인해 말하고 `/ack`
- `src/types/` — 공용 타입
- `src/lib/intent/router.ts` — 기능 고르기: 로컬 모델이 JSON으로 기능 하나(music·clock·home·weather·timeline·reminder·chat)를 고르고, 해당 기능을 force로 부른다 (기능별 정규식 거르기를 건너뜀). 모델 실패나 `INTENT_ROUTER=rules`면 예전 낱말 규칙. 비교: `scripts/compare-intent-router.ts`
- `src/lib/stt/`, `src/lib/voice/` — Whisper 호출, 문장 분리/정리, 호출어 판별
- `scripts/` — 자동 시작 설치, whisper/TTS 서버
- `phone/` — 폰(Termux) 음성 단말 스크립트
- `cloud/timeline/` — 위치 타임라인 API (Cloud Run). 개인 폰 OwnTracks → `POST /owntracks`, 맥은 `/api/locations`·`/api/visits`를 토큰으로 사용. 배포: `gcloud run deploy timeline --source cloud/timeline --project=$GCP_TIMELINE_PROJECT --region=asia-northeast3`. 위치 데이터는 저장소에 절대 넣지 않는다.

## 운영 (자동 시작)

- **맥**: `scripts/install-autostart.sh` — 빌드 후 `~/Library/Application Support/Orion`에 배포하고 launchd 에이전트(`com.orion.web`, `com.orion.whisper`, `com.orion.tts`, `com.orion.caffeinate`) 등록. macOS가 백그라운드 서비스의 `~/Documents` 접근을 막기 때문에 복사본에서 실행한다. **코드를 바꾸면 이 스크립트를 다시 실행해야 반영된다.** 로그: `~/Library/Logs/orion/`. 개발할 땐 `launchctl bootout gui/$(id -u)/com.orion.web` 후 `npm run dev`.
- **폰**: Termux:Boot가 `~/.termux/boot/start-orion`(원본 `phone/termux-boot/start-orion`)을 실행 → sshd, pulseaudio, `~/orion/orion_listen.py` 재시작 루프. 폰 코드 수정 후엔 `scp`로 `~/orion/`에 올리고 `sh ~/.termux/boot/start-orion`.
- 폰 접속: `ssh -i ~/.ssh/orion_phone -p 8022 $ORION_PHONE` (`.env.local`의 `ORION_PHONE=<termux 사용자>@<폰 IP>`) (USB면 `adb forward tcp:8022 tcp:8022` 후 localhost)

## 로드맵

1. ~~Ollama 설치 + 모델 선택~~ ✅
2. ~~`api/chat`에 첫 대화 기능 (스트리밍)~~ ✅
3. ~~대화 기록 / 장기 기억 (SQLite)~~ ✅
4. ~~음성: 맥 STT(Whisper) + 폰 TTS(삼성), "오리온" 웨이크워드~~ ✅
5. ~~자동 시작 (맥 launchd, 폰 Termux:Boot)~~ ✅
6. ~~TTS를 소유자 본인 목소리로 (맥에서 로컬 음성 복제)~~ ✅
7. ~~일정/알림 ("내일 3시에 치과 알려줘" → 시간 되면 폰이 말로 알림)~~ ✅
8. ~~음악: 유튜브 뮤직 ("○○ 틀어줘", 끄기/다음 곡/볼륨)~~ ✅
9. ~~스마트홈: SmartThings ("보일러 온도 확인해줘", "커튼 열어줘")~~ ✅
10. ~~날씨 (Open-Meteo)~~ ✅
11. 위치 타임라인 RAG — 개인 폰 OwnTracks → `cloud/timeline`(GCP) → 맥 `src/lib/timeline/`: 머문 곳 계산(`staypoints.ts`) → 카카오 장소 이름 → 로컬 SQLite + 클라우드 visits → bge-m3 임베딩 → 질문 해석은 로컬 모델이 JSON(장소·기간·묻는 것)으로(`understand.ts`, `TIMELINE_PARSER=rules`면 예전 낱말 규칙), 기간·횟수 계산과 검색은 코드, 애매하면 임베딩 검색 → 로컬 모델이 대답 (Gemini로 보내지 않음). 동기화는 폰이 알림 확인할 때 10분마다. 구글 타임라인 과거 기록은 `scripts/import-google-timeline.ts`
12. 이후: 파일 검색 등 기능 확장

## Next.js 16 주의

@AGENTS.md
