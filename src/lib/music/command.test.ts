import { describe, expect, it } from "vitest";

import { detectMusicCommand, youtubeMusicUrl } from "./command";

describe("음악 명령", () => {
  it.each([
    ["퇴사할께여 틀어줘", "퇴사할께여"],
    ["아이유 노래 좀 들려줘", "아이유 노래"],
    ["신나는 음악 재생해줘", "신나는 음악"],
    ["아이유를 틀어줘", "아이유"],
    ["뉴진스 들어줘", "뉴진스"], // Whisper가 "틀어줘"를 "들어줘"로 받아적는 경우
  ])("%s → 재생 %s", (t, query) => {
    expect(detectMusicCommand(t)).toMatchObject({ action: "play", query });
  });

  it.each(["음악 틀어줘", "노래 틀어줘", "아무거나 틀어줘"])("%s → 아무 음악", (t) => {
    expect(detectMusicCommand(t)).toMatchObject({ action: "play", query: "" });
  });

  it.each([
    ["노래 꺼줘", "pause"],
    ["멈춰.", "pause"],
    ["음악 그만", "pause"],
    ["다음 곡", "next"],
    ["다른 노래", "next"],
    ["이전 곡", "previous"],
    ["다시 틀어줘", "resume"],
    ["소리 좀 키워 줘", "volume_up"],
    ["음악 소리 줄여줘", "volume_down"],
  ])("%s → %s", (t, action) => {
    expect(detectMusicCommand(t)?.action).toBe(action);
  });

  it.each(["오늘 날씨 어때?", "내일 3시에 치과 알려줘", "내 말 좀 들어줘", "티비 꺼줘"])("%s → 음악 아님", (t) => {
    expect(detectMusicCommand(t)).toBeNull();
  });

  it("웹 채팅용 유튜브 뮤직 주소", () => {
    expect(youtubeMusicUrl("아이유")).toBe("https://music.youtube.com/search?q=%EC%95%84%EC%9D%B4%EC%9C%A0");
    expect(youtubeMusicUrl("")).toBe("https://music.youtube.com/");
  });
});
