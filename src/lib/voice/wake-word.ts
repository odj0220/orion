/**
 * "오리온" 호출어 감지.
 * Whisper가 비슷하게 받아적는 변형(오리 온, 오리옹, 오리형 등)까지 허용하고,
 * 문장 앞부분(앞에 "아", "야", "헤이" 같은 말이 붙는 정도)에서만 찾는다.
 */
// 오로지 "오리온" 한 마디에만 반응한다 ("야 오리온", "오리온아" 등은 호출 아님 — 소유자 요청, 2026-12-04)
const WAKE = /^[\s,.!?~]*(?:오\s*리\s*(?:온|옹|언|오|형|운)|orion)[\s,.!?~]*/i;

export interface WakeResult {
  /** 호출어로 시작했는지 */
  woke: boolean;
  /** 호출어를 뺀 나머지 명령 (없으면 빈 문자열) */
  command: string;
}

/** 한글 음절 → 자모 (초성·중성·종성) */
function jamo(text: string): string[] {
  const out: string[] = [];
  for (const ch of text) {
    const code = ch.charCodeAt(0) - 0xac00;
    if (code < 0 || code > 11171) continue;
    out.push(`c${Math.floor(code / 588)}`, `v${Math.floor((code % 588) / 28)}`);
    if (code % 28) out.push(`f${code % 28}`);
  }
  return out;
}

function editDistance(a: string[], b: string[]): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return dp[a.length][b.length];
}

const ORION_JAMO = jamo("오리온");

/**
 * Whisper가 "오리온"을 예상 못 한 모양으로 받아적는 경우 (어리온, 오리원, 우리온 …):
 * 말 전체가 한글 3음절이고 "오리온"과 자모가 1개만 다르면 호출로 본다.
 */
export function soundsLikeWakeWord(transcript: string): boolean {
  const hangul = transcript.replace(/[^가-힣]/g, "");
  if (hangul.length !== 3) return false;
  const d = editDistance(jamo(hangul), ORION_JAMO);
  if (d <= 1) return true;
  // 2개 차이는 가운데가 "리"처럼 ㄹ로 시작할 때만 (우리원·어리언 …). 예전엔 2개를 다 허용했다가 일상 대화에서 잘못 깼지만,
  // 지금은 폰이 앞뒤 0.7초 끊긴 짧은 말만 보내므로 조금 넓혀도 된다 (또렷이 불러도 2개 차이로 받아적혀 놓쳤음, 2026-12-05)
  return d === 2 && Math.floor((hangul.charCodeAt(1) - 0xac00) / 588) === 5;
}

export function detectWakeWord(transcript: string): WakeResult {
  const match = WAKE.exec(transcript.trim());
  if (!match) return { woke: soundsLikeWakeWord(transcript), command: "" };
  const rest = transcript.trim().slice(match[0].length).trim();
  return { woke: true, command: rest };
}

const WAKE_ANYWHERE = /오\s*리\s*(?:온|옹|언|형|운)|orion/i;

/**
 * 음악 재생 중: 가사와 섞여 받아적히므로 문장 어디에든 "오리온"(또는 비슷한 발음)이 있으면 호출로 본다.
 * 각 어절의 3음절 구간을 "오리온"과 자모 1개 차이까지 비교한다 (어리온, 오리원, 우리온 …).
 */
export function containsWakeWord(transcript: string): boolean {
  if (WAKE_ANYWHERE.test(transcript)) return true;
  for (const word of transcript.split(/[^가-힣]+/)) {
    for (let i = 0; i + 3 <= word.length; i++) {
      if (editDistance(jamo(word.slice(i, i + 3)), ORION_JAMO) <= 1) return true;
    }
  }
  return false;
}

/**
 * 진단용: 받아적은 말이 "오리온"과 얼마나 가까운지 (말 내용은 남기지 않고 숫자만 기록하려고).
 * syllables: 한글 음절 수, distance: 3음절 구간 중 "오리온"과 가장 가까운 자모 차이
 */
export function wakeCloseness(transcript: string): { syllables: number; distance: number } {
  const hangul = transcript.replace(/[^가-힣]/g, "");
  if (hangul.length <= 3) return { syllables: hangul.length, distance: editDistance(jamo(hangul), ORION_JAMO) };
  let best = Infinity;
  for (let i = 0; i + 3 <= hangul.length; i++) best = Math.min(best, editDistance(jamo(hangul.slice(i, i + 3)), ORION_JAMO));
  return { syllables: hangul.length, distance: best };
}
