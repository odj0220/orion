import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/llm/ollama", () => ({ chatJson: vi.fn() }));
vi.mock("@/lib/reminders/store", () => ({ cancelReminder: vi.fn(), createReminder: vi.fn(), listUpcoming: vi.fn(() => []) }));

const { mightBeReminder, morningForWake, remindersAtSpokenTime, reminderSpeech } = await import("./intent");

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

describe("morningForWake", () => {
  it("일어나기 알람은 오후라는 말이 없으면 아침", () => {
    expect(morningForWake("6시 반에 일어나야 돼", "일어나기", { time: "18:30" })).toEqual({ time: "06:30", keep_hour: true });
  });
  it("오후·저녁이라고 했으면 그대로", () => {
    expect(morningForWake("저녁 6시 반에 깨워줘", "깨우기", { time: "18:30" })?.time).toBe("18:30");
  });
  it("일어나기와 상관없는 알림은 그대로", () => {
    expect(morningForWake("3시에 회의 알려줘", "회의", { time: "15:00" })?.time).toBe("15:00");
  });
});

describe("remindersAtSpokenTime", () => {
  const r = (id: number, h: number, m: number) => ({ id, title: "일어나기", dueAt: new Date(2026, 11, 7, h, m).getTime(), createdAt: 0, deliveredAt: null, cancelledAt: null });
  const list = [r(1, 6, 30), r(2, 15, 0), r(3, 7, 20)];
  it.each([
    ["6시 반 알람 취소해줘", [1]],
    ["3시 알림 지워줘", [2]],
    ["7시 20분 알람 취소", [3]],
    ["치과 알림 취소해줘", []],
  ])("%s", (t, ids) => expect(remindersAtSpokenTime(t, list).map((x) => x.id)).toEqual(ids));
});
