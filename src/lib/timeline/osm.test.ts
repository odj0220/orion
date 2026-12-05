import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { fromNominatim } = await import("./osm");

describe("OpenStreetMap 응답 → 장소", () => {
  it("이름, 나라·도시·구, 분류", () => {
    expect(
      fromNominatim(
        { name: "가나 라멘", category: "amenity", type: "restaurant", address: { country: "일본", city: "가나시", city_district: "다라구" } },
        "일본",
      ),
    ).toEqual({ name: "가나 라멘", address: "일본 가나시 다라구", category: "amenity > restaurant" });
  });

  it("한국어 이름 → 영어 이름 → 현지어 이름 순", () => {
    expect(fromNominatim({ name: "かな温泉", namedetails: { name: "かな温泉", "name:en": "Kana Onsen", "name:ko": "가나 온천" } }, "일본").name).toBe("가나 온천");
    expect(fromNominatim({ name: "かな温泉", namedetails: { name: "かな温泉", "name:en": "Kana Onsen" } }, "일본").name).toBe("Kana Onsen");
    expect(fromNominatim({ name: "かな温泉", namedetails: { name: "かな温泉" } }, "일본").name).toBe("かな温泉");
  });

  it("이름이 없으면 주소만, 나라도 없으면 대신 넘긴 나라", () => {
    expect(fromNominatim({ name: "", address: { town: "가나마치" } }, "일본")).toEqual({ name: null, address: "일본 가나마치", category: null });
    expect(fromNominatim({}, "해외")).toEqual({ name: null, address: "해외", category: null });
  });
});
