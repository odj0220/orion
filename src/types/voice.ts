import type { MusicAction } from "@/lib/music/command";

/** /api/voice 응답 스트림의 한 줄 */
export type VoiceEvent =
  | { type: "transcript"; text: string }
  | { type: "sentence"; text: string }
  | { type: "empty" }
  /** wake 모드: 호출어가 아닌 말 (무시) */
  | { type: "ignored" }
  /** wake 모드: "오리온"만 부름 → 단말이 띠링 소리를 내고 다음 말을 명령으로 듣는다 */
  | { type: "wake" }
  /** 음악 명령 — 폰이 유튜브 뮤직 앱으로 실행한다 */
  | { type: "music"; action: MusicAction; query?: string }
  | { type: "done" }
  | { type: "error"; message: string };
