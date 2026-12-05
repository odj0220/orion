import { createServer } from "node:http";

import { Firestore } from "@google-cloud/firestore";

import { createHandler } from "./app.js";

const { INGEST_TOKEN, API_TOKEN, PORT = "8080" } = process.env;
if (!INGEST_TOKEN || !API_TOKEN) {
  console.error("INGEST_TOKEN, API_TOKEN 환경변수가 필요합니다.");
  process.exit(1);
}

const db = new Firestore({ ignoreUndefinedProperties: true });
createServer(createHandler(db, { INGEST_TOKEN, API_TOKEN })).listen(Number(PORT), () => {
  console.log(`orion-timeline listening on ${PORT}`);
});
