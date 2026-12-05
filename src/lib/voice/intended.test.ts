import { beforeEach, describe, expect, it, vi } from "vitest";

const chatJson = vi.fn();
vi.mock("@/lib/llm/ollama", () => ({ chatJson: (...args: unknown[]) => chatJson(...args) }));

const { isIntendedRequest } = await import("./intended");

beforeEach(() => {
  chatJson.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("Orion에게 한 요청인지", () => {
  it.each(["음~", "야", "...", "달고잇 �앞뒤"])("%s → LLM에 묻지 않고 바로 무시", async (t) => {
    expect(await isIntendedRequest(t)).toBe(false);
    expect(chatJson).not.toHaveBeenCalled();
  });

  it("LLM 판별 결과를 따른다", async () => {
    chatJson.mockResolvedValueOnce({ request: true });
    expect(await isIntendedRequest("이순신이 누구야?")).toBe(true);
    chatJson.mockResolvedValueOnce({ request: false });
    expect(await isIntendedRequest("빨리 와 밥 먹자")).toBe(false);
  });

  it("판별에 실패하면 평소처럼 대답한다", async () => {
    chatJson.mockRejectedValueOnce(new Error("ollama down"));
    expect(await isIntendedRequest("재밌는 얘기 해줘")).toBe(true);
  });
});
