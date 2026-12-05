import "server-only";

import type { PlaceInfo } from "./kakao";

/**
 * 한국 밖 좌표 → 장소 이름 (OpenStreetMap Nominatim, 무료·키 없음, 클라우드 예외: 좌표만 보낸다).
 * 이용 규칙: 초당 1건까지, 앱을 알 수 있는 User-Agent. 결과는 kakao.ts가 같은 캐시에 저장한다.
 */

const API = "https://nominatim.openstreetmap.org/reverse";
const USER_AGENT = "orion-home-assistant/0.1 (personal, self-hosted)";
const MIN_INTERVAL_MS = 1100;

let nextAt = 0;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface NominatimResult {
  name?: string;
  category?: string;
  type?: string;
  address?: Record<string, string>;
  namedetails?: Record<string, string>;
  error?: string;
}

/** Nominatim 응답 → 이름·주소·분류 ("일본 ○○시 ○○구") */
export function fromNominatim(r: NominatimResult, fallbackCountry: string): PlaceInfo {
  const a = r.address ?? {};
  const country = a.country ?? fallbackCountry;
  const city = a.city ?? a.town ?? a.village ?? a.county ?? a.state;
  const district = a.city_district ?? a.suburb ?? a.quarter ?? a.neighbourhood;
  const address = [country, city, district].filter(Boolean).join(" ");
  const category = r.category && r.type ? `${r.category} > ${r.type}` : null;
  // 소리 내어 읽을 수 있게 한국어 → 영어 → 현지어 이름 순 (TTS는 한자·가나를 읽지 못한다)
  const n = r.namedetails ?? {};
  const name = (n["name:ko"] ?? n["name:en"] ?? r.name ?? "").trim() || null;
  return { name, address: address || fallbackCountry, category };
}

export async function lookupAbroad(lat: number, lon: number, fallbackCountry: string): Promise<PlaceInfo> {
  const wait = nextAt - Date.now();
  nextAt = Math.max(Date.now(), nextAt) + MIN_INTERVAL_MS;
  if (wait > 0) await sleep(wait);
  const res = await fetch(`${API}?format=jsonv2&lat=${lat}&lon=${lon}&zoom=18&namedetails=1&accept-language=ko`, {
    headers: { "User-Agent": USER_AGENT },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Nominatim ${res.status}`);
  const r = (await res.json()) as NominatimResult;
  if (r.error) return { name: null, address: fallbackCountry, category: null };
  return fromNominatim(r, fallbackCountry);
}
