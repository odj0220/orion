import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const chatJson = vi.fn();
vi.mock("@/lib/llm/ollama", () => ({ chatJson: (...a: unknown[]) => chatJson(...a), streamChat: vi.fn(), embed: vi.fn() }));
vi.mock("@/lib/reminders/store", () => ({ cancelReminder: vi.fn(), createReminder: vi.fn(), listUpcoming: vi.fn(() => []) }));

const { handleIntent, route, routeByRules } = await import("./router");

beforeEach(() => chatJson.mockReset());

describe("routeByRules (예전 낱말 규칙)", () => {
  it.each([
    ["퇴사할께여 틀어줘", "music"],
    ["지금 몇 시야?", "clock"],
    ["거실 에어컨 꺼줘", "home"],
    ["내일 날씨 어때?", "weather"],
    ["지난주에 어디 갔었지?", "timeline"],
    ["내일 7시에 알람 맞춰줘", "reminder"],
    ["재밌는 얘기 해줘", "chat"],
  ])("%s → %s", (t, f) => expect(routeByRules(t).feature).toBe(f));
});

describe("route (모델)", () => {
  it("모델이 고른 기능을 쓴다: 낱말 목록에 없는 말투", async () => {
    chatJson.mockResolvedValueOnce({ feature: "reminder" });
    expect((await route("6시 반에 일어나야 돼", "model")).feature).toBe("reminder");
  });
  it("모델이 모르는 값을 내면 대화로 본다", async () => {
    chatJson.mockResolvedValueOnce({ feature: "dance" });
    expect((await route("아무 말", "model")).feature).toBe("chat");
  });
  it("모델이 실패하면 낱말 규칙으로", async () => {
    chatJson.mockRejectedValueOnce(new Error("ollama down"));
    expect((await route("지금 몇 시야?", "model")).feature).toBe("clock");
  });
});

describe("handleIntent (모델)", () => {
  it("시각으로 고르면 낱말 규칙에 안 맞는 말투도 시각으로 답한다", async () => {
    chatJson.mockResolvedValueOnce({ feature: "clock" });
    expect(await handleIntent("지금 대충 몇 시쯤 됐나 궁금하네", "model")).toMatchObject({ type: "reply", text: expect.stringMatching(/^지금은 /) });
  });
  it("음악: 정규식이 알아들으면 모델에 다시 묻지 않는다", async () => {
    chatJson.mockResolvedValueOnce({ feature: "music" });
    expect(await handleIntent("다음 곡", "model")).toEqual({ type: "music", command: { action: "next", reply: "다음 곡이에요." } });
    expect(chatJson).toHaveBeenCalledTimes(1);
  });
  it("음악: 정규식이 못 알아들으면 모델이 동작과 검색어를 뽑는다", async () => {
    chatJson.mockResolvedValueOnce({ feature: "music" }).mockResolvedValueOnce({ action: "play", query: "아이유" });
    expect(await handleIntent("아이유 노래 듣고 싶어", "model")).toEqual({
      type: "music",
      command: { action: "play", query: "아이유", reply: "아이유 틀어드릴게요." },
    });
  });
  it("대화로 고르면 아무 기능도 처리하지 않는다", async () => {
    chatJson.mockResolvedValueOnce({ feature: "chat" });
    expect(await handleIntent("김치찌개 끓이는 법 알려줘", "model")).toBeNull();
  });
});
