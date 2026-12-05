import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";

import { createHandler, toLocation, toVisit } from "./app.js";

/** Firestore 흉내 (메모리) */
function fakeDb() {
  const store = { locations: new Map(), visits: new Map() };
  const query = (name, filters = [], order = null, max = Infinity) => ({
    where: (f, op, v) => query(name, [...filters, [f, op, v]], order, max),
    orderBy: (f) => query(name, filters, f, max),
    limit: (n) => query(name, filters, order, n),
    get: async () => {
      let rows = [...store[name].entries()].filter(([, d]) =>
        filters.every(([f, op, v]) => (op === ">" ? d[f] > v : op === ">=" ? d[f] >= v : d[f] < v)),
      );
      if (order) rows.sort((a, b) => a[1][order] - b[1][order]);
      rows = rows.slice(0, max);
      return { docs: rows.map(([id, d]) => ({ id, data: () => d })) };
    },
  });
  return {
    store,
    collection: (name) => ({
      doc: (id) => ({ id, name, set: async (d) => store[name].set(id, d) }),
      ...query(name),
    }),
    batch: () => {
      const ops = [];
      return { set: (ref, d) => ops.push([ref, d]), commit: async () => ops.forEach(([r, d]) => store[r.name].set(r.id, d)) };
    },
  };
}

async function withServer(fn) {
  const db = fakeDb();
  const server = createServer(createHandler(db, { INGEST_TOKEN: "in-secret", API_TOKEN: "api-secret" }));
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await fn(base, db);
  } finally {
    server.close();
  }
}

const basic = (pw) => `Basic ${Buffer.from(`me:${pw}`).toString("base64")}`;
const loc = { _type: "location", lat: 37.5, lon: 127.0, tst: 1_700_000_000, acc: 12, topic: "owntracks/me/galaxy" };

test("toLocation: OwnTracks 위치만 받아 기기·시각으로 id를 만든다", () => {
  const r = toLocation(loc, 1);
  assert.equal(r.id, "galaxy_1700000000");
  assert.deepEqual({ t: r.data.t, lat: r.data.lat, device: r.data.device }, { t: 1_700_000_000_000, lat: 37.5, device: "galaxy" });
  assert.equal(toLocation({ ...loc, _type: "transition" }), null);
  assert.equal(toLocation({ ...loc, lat: 120 }), null);
  assert.equal(toLocation({ ...loc, lat: "37" }), null);
});

test("toVisit: 잘못된 항목은 거른다", () => {
  assert.ok(toVisit({ id: "g_1", start: 1, end: 2, lat: 1, lon: 2, name: "카페" }));
  assert.equal(toVisit({ id: "bad id!", start: 1, end: 2, lat: 1, lon: 2 }), null);
  assert.equal(toVisit({ id: "g_1", start: 3, end: 2, lat: 1, lon: 2 }), null);
});

test("POST /owntracks: 토큰이 맞을 때만 저장하고 [] 응답", async () => {
  await withServer(async (base, db) => {
    const post = (pw, body) =>
      fetch(`${base}/owntracks`, { method: "POST", headers: { authorization: basic(pw) }, body: JSON.stringify(body) });
    assert.equal((await post("wrong", loc)).status, 401);
    assert.equal(db.store.locations.size, 0);

    const res = await post("in-secret", loc);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), []);
    assert.equal(db.store.locations.size, 1);

    await post("in-secret", loc); // 같은 위치를 다시 보내도 중복 저장 안 됨
    await post("in-secret", { _type: "lwt" });
    assert.equal(db.store.locations.size, 1);
  });
});

test("/api: API 토큰 필요, 위치 조회와 머문 곳 저장·조회", async () => {
  await withServer(async (base) => {
    const api = (path, init = {}) => fetch(`${base}${path}`, { ...init, headers: { authorization: "Bearer api-secret" } });
    assert.equal((await fetch(`${base}/api/locations`)).status, 401);
    assert.equal((await fetch(`${base}/api/locations`, { headers: { authorization: "Bearer in-secret" } })).status, 401);

    await fetch(`${base}/owntracks`, { method: "POST", headers: { authorization: basic("in-secret") }, body: JSON.stringify(loc) });
    await fetch(`${base}/owntracks`, { method: "POST", headers: { authorization: basic("in-secret") }, body: JSON.stringify({ ...loc, tst: loc.tst + 60 }) });
    const all = await (await api("/api/locations?since=0")).json();
    assert.equal(all.locations.length, 2);
    const newer = await (await api(`/api/locations?since=${loc.tst * 1000}`)).json();
    assert.equal(newer.locations.length, 1);

    const visit = { id: "g_1", start: 1000, end: 5000, lat: 37.5, lon: 127, name: "카페", source: "google" };
    const put = await api("/api/visits", { method: "PUT", body: JSON.stringify({ visits: [visit] }) });
    assert.deepEqual(await put.json(), { saved: 1 });
    assert.equal((await api("/api/visits", { method: "PUT", body: JSON.stringify({ visits: [{ id: "x" }] }) })).status, 400);
    const got = await (await api("/api/visits?from=0&to=2000")).json();
    assert.equal(got.visits[0].name, "카페");
  });
});

test("잘못된 JSON은 400", async () => {
  await withServer(async (base) => {
    const res = await fetch(`${base}/owntracks`, { method: "POST", headers: { authorization: basic("in-secret") }, body: "{oops" });
    assert.equal(res.status, 400);
  });
});
