# Orion

로컬 LLM으로 돌아가는 개인 AI 비서. 소유자 개인용으로, 내 맥에서만 동작합니다.

## 핵심 원칙

- **API 토큰을 쓰지 않는다.** Claude/OpenAI 등 유료 API 키 기반 설계는 제안하지 않는다. LLM은 Ollama(로컬)로만 호출한다.
- 개발/실행 머신: Apple M1 Max, RAM 32GB. 4bit 양자화 기준 14B는 여유, 32B급까지 가능.
- 한국어 응답 품질이 중요하다 (모델 선택 시 Qwen, EXAONE 계열 등 고려).

## 스택

- Next.js 16 (App Router, `src/` 디렉토리) + TypeScript + Tailwind
- Ollama: `OLLAMA_HOST` (기본 `http://localhost:11434`), `OLLAMA_MODEL`
- SQLite: 대화 기록 / 메모 저장 (`DATABASE_PATH`, 기본 `./data/orion.db`)
- 환경변수 템플릿은 `.env.example`, 실제 값은 `.env.local` (git 제외)

## 디렉토리

- `src/app/api/chat/` — 채팅 API (Ollama 호출, 스트리밍)
- `src/components/chat/` — 채팅 UI
- `src/lib/llm/` — Ollama 클라이언트
- `src/lib/db/` — SQLite 연결 / 스키마
- `src/lib/memory/` — 대화 기록·장기 기억 로직
- `src/types/` — 공용 타입
- `data/` — 로컬 DB 파일 (git 제외)

## 로드맵

1. Ollama 설치 + 모델 선택 (아직 미설치)
2. `api/chat`에 첫 대화 기능 (스트리밍)
3. 대화 기록 / 장기 기억 (SQLite)
4. 이후: 일정, 파일 검색, 음성 등 기능 확장

## Next.js 16 주의

@AGENTS.md
