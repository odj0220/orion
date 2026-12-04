# Orion

로컬 LLM(Ollama)으로 돌아가는 개인 AI 비서. API 토큰 비용 없이 내 맥에서 동작합니다.

## 스택

- Next.js (App Router) + TypeScript + Tailwind
- Ollama: 로컬 LLM 실행
- SQLite: 대화 기록 / 메모 저장

## 디렉토리 구조

```
src/
  app/
    api/chat/        # 채팅 API (Ollama 호출, 스트리밍)
    page.tsx         # 채팅 UI 진입점
  components/
    chat/            # 채팅 UI 컴포넌트
  lib/
    llm/             # Ollama 클라이언트
    db/              # SQLite 연결 / 스키마
    memory/          # 대화 기록·장기 기억 로직
  types/             # 공용 타입
data/                # 로컬 DB 파일 (git 제외)
```

## 시작하기

```bash
brew install ollama
ollama serve
ollama pull <모델명>

cp .env.example .env.local   # OLLAMA_MODEL 채우기
npm install
npm run dev
```
