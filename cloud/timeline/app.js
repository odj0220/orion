/**
 * Orion 타임라인 API — 위치 기록을 받아 Firestore에 쌓고, 꺼내 쓸 수 있게 한다 (Cloud Run).
 *
 *  POST /owntracks          개인 폰 OwnTracks(HTTP 모드)가 위치를 보낸다. Basic 인증의 비밀번호 = INGEST_TOKEN
 *  GET  /api/locations      ?since=<ms>&limit=<n>  원본 위치 (오래된 것부터)          Bearer API_TOKEN
 *  PUT  /api/visits         { visits: [...] }       머문 곳(장소 이름 포함) 저장/갱신   Bearer API_TOKEN
 *  GET  /api/visits         ?from=<ms>&to=<ms>      머문 곳 조회                        Bearer API_TOKEN
 *  GET  /health
 *
 * 저장 구조 (Firestore)
 *  locations/{device}_{tst}  { device, t(ms), lat, lon, acc, alt, vel, batt, conn, receivedAt }
 *  visits/{id}               { start, end, lat, lon, name, address, category, semanticType, source, updatedAt }
 */
import { timingSafeEqual } from "node:crypto";

const MAX_BODY = 1_000_000;
const MAX_LIMIT = 5000;
const MAX_VISITS_PER_PUT = 500;

function sameSecret(given, expected) {
  if (!expected || typeof given !== "string") return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function send(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

async function readJson(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw Object.assign(new Error("too large"), { status: 413 });
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "null");
  } catch {
    throw Object.assign(new Error("bad json"), { status: 400 });
  }
}

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** OwnTracks location 메시지 → 저장할 문서. 위치가 아니면 null */
export function toLocation(msg, now = Date.now()) {
  if (!msg || msg._type !== "location") return null;
  const lat = num(msg.lat);
  const lon = num(msg.lon);
  const tst = num(msg.tst);
  if (lat === null || lon === null || tst === null || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  // topic: owntracks/<user>/<device>
  const device = String(msg.topic ?? "").split("/")[2] || String(msg.tid ?? "phone");
  return {
    id: `${device.replace(/[^\w-]/g, "_")}_${tst}`,
    data: {
      device,
      t: tst * 1000,
      lat,
      lon,
      acc: num(msg.acc),
      alt: num(msg.alt),
      vel: num(msg.vel),
      batt: num(msg.batt),
      conn: typeof msg.conn === "string" ? msg.conn : null,
      receivedAt: now,
    },
  };
}

/** PUT /api/visits 의 한 항목 검사 */
export function toVisit(v, now = Date.now()) {
  if (!v || typeof v.id !== "string" || !/^[\w-]{1,128}$/.test(v.id)) return null;
  const start = num(v.start);
  const end = num(v.end);
  const lat = num(v.lat);
  const lon = num(v.lon);
  if (start === null || end === null || end < start || lat === null || lon === null) return null;
  const str = (s) => (typeof s === "string" ? s.slice(0, 300) : null);
  return {
    id: v.id,
    data: {
      start,
      end,
      lat,
      lon,
      name: str(v.name),
      address: str(v.address),
      category: str(v.category),
      semanticType: str(v.semanticType),
      source: str(v.source),
      updatedAt: now,
    },
  };
}

/**
 * db: Firestore와 같은 모양의 객체 (테스트에선 가짜를 넘긴다)
 * env: { INGEST_TOKEN, API_TOKEN }
 */
export function createHandler(db, env) {
  return async function handler(req, res) {
    const url = new URL(req.url, "http://local");
    try {
      if (req.method === "GET" && url.pathname === "/health") return send(res, 200, { ok: true });

      if (req.method === "POST" && url.pathname === "/owntracks") {
        const [scheme, encoded] = (req.headers.authorization ?? "").split(" ");
        const password = scheme === "Basic" ? Buffer.from(encoded ?? "", "base64").toString().split(":").slice(1).join(":") : "";
        if (!sameSecret(password, env.INGEST_TOKEN)) return send(res, 401, { error: "unauthorized" });
        const body = await readJson(req);
        const loc = toLocation(body);
        if (loc) await db.collection("locations").doc(loc.id).set(loc.data);
        return send(res, 200, []); // OwnTracks는 JSON 배열 응답을 기대한다
      }

      if (url.pathname.startsWith("/api/")) {
        const bearer = (req.headers.authorization ?? "").replace(/^Bearer /, "");
        if (!sameSecret(bearer, env.API_TOKEN)) return send(res, 401, { error: "unauthorized" });

        if (req.method === "GET" && url.pathname === "/api/locations") {
          const since = Number(url.searchParams.get("since") ?? 0) || 0;
          const limit = Math.min(MAX_LIMIT, Math.max(1, Number(url.searchParams.get("limit") ?? 1000) || 1000));
          const snap = await db.collection("locations").where("t", ">", since).orderBy("t").limit(limit).get();
          return send(res, 200, { locations: snap.docs.map((d) => ({ id: d.id, ...d.data() })) });
        }

        if (req.method === "PUT" && url.pathname === "/api/visits") {
          const body = await readJson(req);
          const items = Array.isArray(body?.visits) ? body.visits : [];
          if (items.length > MAX_VISITS_PER_PUT) return send(res, 400, { error: `max ${MAX_VISITS_PER_PUT} visits` });
          const visits = items.map((v) => toVisit(v));
          if (visits.some((v) => !v)) return send(res, 400, { error: "invalid visit" });
          const batch = db.batch();
          for (const v of visits) batch.set(db.collection("visits").doc(v.id), v.data);
          if (visits.length) await batch.commit();
          return send(res, 200, { saved: visits.length });
        }

        if (req.method === "GET" && url.pathname === "/api/visits") {
          const from = Number(url.searchParams.get("from") ?? 0) || 0;
          const to = Number(url.searchParams.get("to") ?? Number.MAX_SAFE_INTEGER) || Number.MAX_SAFE_INTEGER;
          const snap = await db.collection("visits").where("start", ">=", from).where("start", "<", to).orderBy("start").limit(MAX_LIMIT).get();
          return send(res, 200, { visits: snap.docs.map((d) => ({ id: d.id, ...d.data() })) });
        }
      }

      return send(res, 404, { error: "not found" });
    } catch (err) {
      if (err.status) return send(res, err.status, { error: err.message });
      console.error(err);
      return send(res, 500, { error: "internal" });
    }
  };
}
