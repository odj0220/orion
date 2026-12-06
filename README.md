# Orion

집에서 쓰는 개인 한국어 음성 비서. 대화·음성 인식·목소리는 모두 **내 맥에서 로컬로** 처리해서 유료 API 토큰을 쓰지 않는다. 오래된 안드로이드폰을 늘 듣고 있는 음성 단말로 쓴다.

```
 "오리온"  →  [폰: 상시 듣기]  ──말 한 마디──▶  [맥: Whisper → 의도 판별 → Ollama]
                    ▲                                          │
                    └────────── 목소리(TTS) 문장 단위 ◀─────────┘
                    │
              블루투스 스피커
```

## 할 수 있는 것

| 기능 | 예시 | 처리 |
|---|---|---|
| 대화 | "재밌는 얘기 해줘" | Ollama (`exaone3.5:7.8b`), 대화 기록·장기 기억 |
| 검색 | "요즘 환율 어때?" | 최신 정보가 필요하거나 로컬 모델이 모를 때만 Gemini |
| 알림 | "내일 3시에 치과 알려줘" | 시간이 되면 폰이 말로 알려줌 |
| 음악 | "○○ 틀어줘", "다음 곡", "소리 줄여줘" | 폰의 유튜브 뮤직 앱 |
| 스마트홈 | "보일러 몇 도야?", "커튼 열어줘", "TV 꺼줘" | 삼성 SmartThings |
| 날씨 | "내일 날씨", "다음 주 수요일 비 와?", "양평 주말 날씨" | Open-Meteo (키 없음). 질문 해석은 로컬 모델, 요일·날짜 계산은 코드, 표에 없는 지역은 카카오 주소 검색 |
| 시각 | "지금 몇 시야?", "오늘 며칠이야?" | 코드 |
| 위치 기록 (RAG) | "작년 여름에 어디 갔었지?", "지난달 병원 언제 갔어?" | 개인 폰 OwnTracks → GCP 타임라인 API → 로컬 임베딩 검색 + Ollama |

웹 채팅(`http://<맥 IP>:3000`)으로도 같은 기능을 쓸 수 있다.

**기능 고르기**: 말이 어느 기능 몫인지는 로컬 모델이 먼저 고른다(`src/lib/intent/router.ts`). 그래서 "6시 반에 일어나야 돼"(알림), "우산 챙겨야 돼?"(날씨), "아이유 노래 듣고 싶어"(음악)처럼 정해진 낱말이 없어도 알아듣는다. 기능 안의 세부 판단(무엇을·언제·어느 방)과 대답 문장은 각 기능이 처리한다. 예문 34개 비교에서 예전 낱말 규칙은 28개, 모델은 34개를 맞혔고 한 번에 약 0.3초 걸린다(`scripts/compare-intent-router.ts`). 모델이 실패하거나 `INTENT_ROUTER=rules`이면 예전 낱말 규칙으로 고른다.

## 구성

- **맥 (두뇌)**: Apple Silicon 맥. 아래 프로그램을 상시 실행한다.
  - Next.js 서버
  - Ollama (LLM)
  - whisper.cpp (음성 인식)
  - Qwen3-TTS (목소리 복제 TTS, mlx-audio)
- **안드로이드폰 (귀와 입)**: Termux에서 늘 듣다가 "오리온"이라고 부르면 띠링 → 명령 녹음 → 대답을 재생한다. 설치 방법은 [`phone/README.md`](phone/README.md)에 있다.
- **위치 타임라인**: 개인 폰의 OwnTracks가 위치를 [`cloud/timeline`](cloud/timeline/README.md)(Cloud Run + Firestore)에 쌓는다. 맥이 10분마다 가져와 머문 곳을 계산하고, 카카오로 장소 이름을 붙이고, 임베딩해서 질문에 답한다. 구글 타임라인 과거 기록은 `npx tsx --conditions=react-server --env-file=.env.local scripts/import-google-timeline.ts <Timeline.json>`로 넣는다.
- **클라우드 예외**: SmartThings(기기 조작), Open-Meteo(날씨, 좌표만 전송), Gemini(검색, 질문과 최근 대화 몇 마디만 전송), GCP(위치 타임라인 원본), 카카오 로컬(좌표 → 장소 이름), OpenStreetMap(한국 밖 좌표 → 장소 이름). 대화·검색·대답 생성은 로컬에서 처리한다.

### 호출어 "오리온"
- "오리온" **한 마디에만** 반응한다. "오리온 날씨 알려줘"처럼 이어서 말하면 무시한다.
- 조용할 때는 앞뒤로 0.7초 끊긴 말에, 주변이 시끄러울 때는 주변보다 1.6배 크게 부른 소리에 반응한다.
- 음악이 나올 때는 문장 어디에 들어 있어도 반응한다.
- Whisper가 다르게 받아적는 비슷한 3음절 발음(어리온, 오리원 등, 자모 1개 차이)도 인정한다.
- 띠링 뒤에 들어온 말이 Orion에게 한 요청이 아니면 대답하지 않는다. 가족끼리 한 말이나 긴 대화가 여기에 해당한다.

## 디렉토리

```
src/
  app/
    api/chat/          # 웹 채팅 (스트리밍)
    api/voice/         # 음성 한 턴: 받아적기 → 호출어/의도 → 대답 (NDJSON 스트림)
    api/tts/           # 문장 → 목소리 PCM
    api/reminders/     # 알림 목록, 폰이 확인 후 ack
    api/conversations/ # 대화 기록
    api/memories/      # 장기 기억
  components/chat/     # 채팅 UI
  lib/
    llm/               # Ollama, Gemini, 대답 라우팅(로컬 ↔ 검색)
    stt/               # whisper.cpp 서버 호출
    intent/            # 기능 고르기 (로컬 모델, 실패하면 낱말 규칙)
    voice/             # 호출어 판별, 요청 판별, 문장 분리/정리
    memory/ db/        # SQLite (node:sqlite 내장) 대화 기록·장기 기억
    reminders/         # 알림: LLM은 JSON만, 날짜 계산·대답은 코드
    music/             # 음악 명령 판별 (정규식)
    smarthome/         # SmartThings
    weather/ clock/    # 날씨, 시각
    timeline/          # 위치 기록: 머문 곳 계산, 카카오 장소 이름, 동기화, 임베딩 검색(RAG)
scripts/
  install-autostart.sh # 빌드 후 launchd 등록 (web / whisper / tts / caffeinate)
  whisper-server.sh    # whisper.cpp 서버
  tts_server.py        # 목소리 복제 TTS 서버
  phone-adb-wifi.sh    # 폰 재부팅 후 음악 제어용 무선 ADB 연결
phone/                 # 폰(Termux) 상시 듣기 프로그램과 안내 문서
cloud/timeline/        # 위치 타임라인 API (GCP Cloud Run + Firestore)
```

## 시작하기 (맥)

```bash
# 1. LLM
brew install ollama
ollama pull exaone3.5:7.8b
ollama pull bge-m3            # 위치 기록 검색용 임베딩

# 2. 음성 인식
brew install whisper-cpp
mkdir -p ~/.cache/orion/whisper
curl -L -o ~/.cache/orion/whisper/ggml-large-v3-turbo-q5_0.bin \
  https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin

# 3. 목소리 TTS (선택. 없으면 폰이 삼성 TTS로 말한다)
uv venv ~/.cache/orion/tts-venv --python 3.12
uv pip install --python ~/.cache/orion/tts-venv/bin/python mlx-audio soundfile
#    목소리 샘플: ~/.cache/orion/voice/ref.wav (8~12초) + ref.txt (실제로 말한 문장 그대로)

# 4. 설정
cp .env.example .env.local   # 값 채우기 (아래 표)
npm install

# 5. 실행
npm run dev                         # 개발
scripts/install-autostart.sh        # 상시 실행 (코드나 .env.local을 바꾸면 다시 실행)
```

상시 실행하는 동안은 맥이 잠자기에 들어가지 않는다(`caffeinate`). 덮개를 닫는 클램쉘 모드에서는 내장 마이크가 꺼진다는 점에 주의한다.

### 환경변수 (`.env.local`)

| 이름 | 설명 |
|---|---|
| `OLLAMA_HOST`, `OLLAMA_MODEL` | Ollama 주소, 모델 |
| `DATABASE_PATH` | SQLite 파일 (비우면 `~/Library/Application Support/Orion/orion.db`) |
| `WHISPER_HOST`, `TTS_HOST` | 로컬 음성 서버 주소 |
| `WEATHER_LAT`, `WEATHER_LON`, `WEATHER_PLACE` | 날씨 기본 위치 (집) |
| `SMARTTHINGS_TOKEN` | SmartThings 개인 토큰 (선택) |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | 검색용 Gemini (선택) |
| `ORION_PHONE` | 폰 SSH 주소 `<termux 사용자>@<폰 IP>` |
| `ORION_DEV_ORIGINS` | 개발 서버에 폰 접속 허용 (예: `192.168.0.*`) |

집 위치, 기기 주소처럼 집마다 다른 값은 코드에 넣지 않고 `.env.local`(맥)과 `~/orion/orion.env`(폰)에 둔다.

## 테스트

```bash
npm test            # 전체
npm run test:web    # 맥 쪽 (Vitest): 호출어, 음악 명령, 문장 분리, 시계, 알림 시간, 날씨(네트워크 대신 가짜 응답), 요청 판별
npm run test:phone  # 폰 쪽 (Python unittest): 가짜 마이크 소리로 호출어 잘라내기(앞뒤 공백, 크게 부르기), 음량, WAV
```

테스트는 Ollama, Whisper, 폰, 인터넷 없이 돈다.

## 운영

- 로그: `~/Library/Logs/orion/` (web, whisper, tts)
- 상태: `launchctl list | grep com.orion`
- 개발 중에는 `launchctl bootout gui/$(id -u)/com.orion.web` 후 `npm run dev`
