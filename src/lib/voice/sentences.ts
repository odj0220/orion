/**
 * TTS로 읽기 좋게 마크다운 기호와 이모지를 지운다.
 */
export function cleanForSpeech(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\*\*|__|\*|~~/g, "")
    .replace(/^\s*#{1,6}\s*/gm, "")
    .replace(/^\s*(?:[-•]|\d+[.)])\s+/gm, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\p{Extended_Pictographic}️?/gu, "")
    // LLM이 가끔 섞는 다른 문자(아랍·키릴·한자·가나 등)는 TTS가 이상하게 읽으므로 지운다
    .replace(/[\p{Script=Arabic}\p{Script=Cyrillic}\p{Script=Hebrew}\p{Script=Thai}\p{Script=Devanagari}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+/gu, "")
    .replace(/[ \t]+/g, " ")
    .trim();
}

// 문장 끝: 마침표/물음표/느낌표/물결 뒤에 공백이나 줄바꿈, 또는 줄바꿈 자체
const BOUNDARY = /([.!?~。]+)(?=\s)|\n+/;

/**
 * 스트리밍으로 들어오는 텍스트 조각을 받아, 완성된 문장 단위로 내보낸다.
 */
export function createSentenceSplitter() {
  let buffer = "";

  function take(final: boolean): string[] {
    const out: string[] = [];
    let match: RegExpExecArray | null;
    while ((match = BOUNDARY.exec(buffer))) {
      const end = match.index + match[0].length;
      const sentence = cleanForSpeech(buffer.slice(0, end));
      buffer = buffer.slice(end);
      if (sentence) out.push(sentence);
    }
    if (final) {
      const rest = cleanForSpeech(buffer);
      buffer = "";
      if (rest) out.push(rest);
    }
    return out;
  }

  return {
    push: (chunk: string) => {
      buffer += chunk;
      return take(false);
    },
    flush: () => take(true),
  };
}
