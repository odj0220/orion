import "server-only";

/**
 * 삼성 SmartThings API (클라우드 — CLAUDE.md의 유일한 예외).
 * 토큰: SMARTTHINGS_TOKEN (24시간짜리 개인 토큰, 테스트용). 이후 OAuth 자동 갱신으로 바꾼다.
 */

const API = "https://api.smartthings.com/v1";

export type DeviceKind = "boiler" | "aircon" | "curtain" | "washer" | "dryer" | "dishwasher" | "tv" | "other";

export interface HomeDevice {
  id: string;
  label: string;
  kind: DeviceKind;
  /** 라벨에서 기기 종류를 뺀 방 이름 ("안방 보일러" → "안방"), 없으면 "" */
  room: string;
}

/** 조작하지 않는 기기 (안전·소유자 요청) */
const IGNORED = [/엘리베이터/, /인덕션/, /쿡탑|cooktop/i];

function kindOf(label: string, type: string): DeviceKind {
  if (/보일러/.test(label)) return "boiler";
  if (/에어컨/.test(label) || /Air Conditioner/.test(type)) return "aircon";
  if (/커튼/.test(label)) return "curtain";
  if (/Washer/.test(type) || /세탁기/.test(label)) return "washer";
  if (/Dryer/.test(type) || /건조기/.test(label)) return "dryer";
  if (/Dishwasher/.test(type) || /식기세척기/.test(label)) return "dishwasher";
  if (/TV/.test(type)) return "tv";
  return "other";
}

function token(): string {
  const t = process.env.SMARTTHINGS_TOKEN;
  if (!t) throw new SmartThingsError("SmartThings 토큰이 설정되지 않았어요.");
  return t;
}

export class SmartThingsError extends Error {}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token()}`, "Content-Type": "application/json", ...init?.headers },
    signal: AbortSignal.timeout(10_000),
  });
  if (res.status === 401) throw new SmartThingsError("SmartThings 연결이 만료됐어요. 다시 연결해 주세요.");
  if (!res.ok) throw new SmartThingsError(`SmartThings 오류 (${res.status})`);
  return (await res.json()) as T;
}

let cache: { at: number; devices: HomeDevice[] } | null = null;

/** 기기 목록 (10분 캐시) */
export async function listDevices(): Promise<HomeDevice[]> {
  if (cache && Date.now() - cache.at < 10 * 60_000) return cache.devices;
  const data = await call<{ items: { deviceId: string; label?: string; name?: string; deviceTypeName?: string; type?: string }[] }>(
    "/devices",
  );
  const devices = data.items
    .map((d) => {
      const label = (d.label || d.name || "").trim();
      const kind = kindOf(label, d.deviceTypeName ?? d.type ?? "");
      // 방이 있는 기기만 라벨에서 방 이름을 뽑는다 ("안방 보일러" → "안방")
      const room = ["boiler", "aircon", "curtain"].includes(kind)
        ? label.replace(/보일러|에어컨|커튼/g, "").trim()
        : "";
      return { id: d.deviceId, label, kind, room };
    })
    .filter((d) => d.label && !IGNORED.some((re) => re.test(d.label)));
  cache = { at: Date.now(), devices };
  return devices;
}

type Status = Record<string, Record<string, { value: unknown; unit?: string }>>;

export async function getStatus(id: string): Promise<Status> {
  return call<Status>(`/devices/${id}/components/main/status`);
}

export async function sendCommand(id: string, capability: string, command: string, args: unknown[] = []): Promise<void> {
  const res = await call<{ results?: { status: string }[] }>(`/devices/${id}/commands`, {
    method: "POST",
    body: JSON.stringify({ commands: [{ component: "main", capability, command, arguments: args }] }),
  });
  const status = res.results?.[0]?.status;
  if (status && status !== "ACCEPTED" && status !== "COMPLETED") throw new SmartThingsError(`명령이 거부됐어요 (${status})`);
}

export function value<T = unknown>(status: Status, capability: string, attribute: string): T | undefined {
  return status[capability]?.[attribute]?.value as T | undefined;
}

let health: { at: number; ok: boolean } | null = null;

/** 연결 상태 (1시간 캐시). 토큰이 만료됐으면 false. 토큰이 없거나 네트워크 오류면 true(알릴 일 아님) */
export async function smartThingsHealthy(): Promise<boolean> {
  if (!process.env.SMARTTHINGS_TOKEN) return true;
  if (health && Date.now() - health.at < 60 * 60_000) return health.ok;
  let ok = true;
  try {
    await call("/locations");
  } catch (err) {
    ok = !(err instanceof SmartThingsError && /만료/.test(err.message));
  }
  health = { at: Date.now(), ok };
  return ok;
}
