/**
 * 음악 명령 판별 — LLM 없이 정해진 말투로 빠르게 판별한다.
 * 실제 재생은 폰의 유튜브 뮤직 앱이 한다 (맥은 무엇을 할지만 알려준다).
 */

export type MusicAction = "play" | "pause" | "resume" | "next" | "previous" | "volume_up" | "volume_down";

export interface MusicCommand {
  action: MusicAction;
  /** play: 검색어 (빈 문자열이면 "아무 음악" — 앱이 알아서 고른다) */
  query?: string;
  /** 사용자에게 할 짧은 대답 */
  reply: string;
}

const MUSIC_WORD = /음악|노래|뮤직|곡|재생/;
const GENERIC_QUERY = /^(?:음악|노래|아무\s*(?:노래|음악|거나)|아무거나|뮤직|유튜브\s*뮤직)$/;

function clean(text: string): string {
  return text.replace(/[.!?~,]+/g, " ").replace(/\s+/g, " ").trim();
}

/** 웹에서 여는 유튜브 뮤직 주소 (브라우저에 로그인된 본인 계정으로 재생) */
export function youtubeMusicUrl(query: string): string {
  return query ? `https://music.youtube.com/search?q=${encodeURIComponent(query)}` : "https://music.youtube.com/";
}

export function detectMusicCommand(raw: string): MusicCommand | null {
  const text = clean(raw);

  if (/(?:다음|딴|다른)\s*(?:곡|노래)|넘겨|스킵/.test(text)) return { action: "next", reply: "다음 곡이에요." };
  if (/(?:이전|앞)\s*(?:곡|노래)/.test(text)) return { action: "previous", reply: "이전 곡이에요." };

  if (/(?:소리|볼륨|음량)/.test(text) || MUSIC_WORD.test(text)) {
    if (/키워|올려|크게|높여/.test(text)) return { action: "volume_up", reply: "소리를 키울게요." };
    if (/줄여|내려|작게|낮춰/.test(text)) return { action: "volume_down", reply: "소리를 줄일게요." };
  }

  // "음악 꺼줘", "노래 멈춰", "그만 틀어", 또는 짧게 "꺼줘" / "멈춰"
  if (
    (MUSIC_WORD.test(text) && /꺼|멈춰|멈추|정지|중지|그만/.test(text)) ||
    /^(?:꺼|꺼\s*줘|멈춰|멈춰\s*줘|정지|그만)$/.test(text)
  ) {
    return { action: "pause", reply: "음악을 멈출게요." };
  }

  if (/(?:다시|계속|이어서)\s*(?:틀어|재생|들려)/.test(text)) return { action: "resume", reply: "다시 틀어드릴게요." };

  // "퇴사할께여 틀어줘", "아이유 노래 좀 들려줘", "신나는 음악 재생해줘"
  // Whisper가 "틀어줘"를 "들어줘"로 받아적는 경우가 많다 (단, "내 말 좀 들어줘"는 제외)
  const m =
    /^(.*?)\s*(?:좀\s*)?(?:틀어|재생해|재생 해|들려|플레이)/.exec(text) ??
    (/말|얘기|이야기|부탁|소원/.test(text) ? null : /^(.+?)\s*(?:좀\s*)?들어\s*줘/.exec(text));
  if (m) {
    const query = m[1].replace(/\s*(?:을|를)$/, "").trim();
    if (!query || GENERIC_QUERY.test(query)) return { action: "play", query: "", reply: "음악 틀어드릴게요." };
    return { action: "play", query, reply: `${query} 틀어드릴게요.` };
  }
  return null;
}
