import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/llm/ollama", () => ({ chatJson: vi.fn() }));
vi.mock("@/lib/reminders/store", () => ({ cancelReminder: vi.fn(), createReminder: vi.fn(), listUpcoming: vi.fn(() => []) }));

const { mightBeReminder, reminderSpeech } = await import("./intent");

describe("mightBeReminder", () => {
  it.each(["내일 아침 7시에 알람 맞춰줘", "6시 반 알람", "30분 뒤에 깨워 줄래?", "3시에 치과 알려줘", "알림 뭐 있어?", "치과 알림 취소해줘"])(
    "알림 판별로 보낸다: %s",
    (t) => expect(mightBeReminder(t)).toBe(true),
  );
  it.each(["오늘 날씨 어때?", "재밌는 얘기 해줘", "보일러 몇 도야?"])("보내지 않는다: %s", (t) =>
    expect(mightBeReminder(t)).toBe(false),
  );
});

describe("reminderSpeech", () => {
  const due = new Date(2026, 11, 6, 7, 0).getTime();
  it("내용 없는 알람은 시각을 말한다", () => {
    expect(reminderSpeech("알람", due, new Date(due))).toMatch(/^알람이에요\. .*7시/);
  });
  it("내용이 있으면 내용을 말한다", () => {
    expect(reminderSpeech("치과 가기", due, new Date(due))).toBe("알림이에요. 치과 가기, 잊지 마세요.");
  });
});
