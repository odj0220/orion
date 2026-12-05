import "server-only";

import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const WHISPER_HOST = process.env.WHISPER_HOST || "http://127.0.0.1:8178";

/**
 * 녹음 파일을 whisper.cpp 서버로 보내 한국어 텍스트로 바꾼다.
 * whisper 서버는 16kHz mono WAV만 받으므로, WAV가 아니면(m4a/aac 등)
 * macOS 내장 afconvert로 먼저 변환한다. WAV는 16kHz mono로 보내야 한다.
 */
export async function transcribe(audio: Uint8Array, contentType = ""): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "orion-stt-"));
  try {
    const isWav = /wav/i.test(contentType);
    const input = join(dir, isWav ? "input.wav" : "input.m4a");
    const wav = join(dir, "converted.wav");
    await writeFile(input, audio);
    if (!isWav) {
      await execFileAsync("afconvert", ["-f", "WAVE", "-d", "LEI16@16000", "-c", "1", input, wav]);
    }

    const form = new FormData();
    form.append("file", new Blob([await readFile(isWav ? input : wav)], { type: "audio/wav" }), "input.wav");
    form.append("response_format", "json");
    form.append("temperature", "0.0");

    const res = await fetch(`${WHISPER_HOST}/inference`, { method: "POST", body: form });
    if (!res.ok) {
      throw new Error(`Whisper 요청 실패 (${res.status}): ${await res.text().catch(() => "")}`);
    }
    const { text } = (await res.json()) as { text?: string };
    // Whisper는 구간마다 줄바꿈을 넣으므로 한 문장으로 합친다
    return (text ?? "").replace(/\s+/g, " ").trim();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
