# Orion 타임라인 API (Cloud Run + Firestore)

개인 폰의 위치 기록을 클라우드에 쌓아 두고, Orion(맥)이나 다른 프로그램이 꺼내 쓸 수 있게 하는 작은 API.

```
개인 폰 OwnTracks ──POST /owntracks──▶ Cloud Run ──▶ Firestore (locations, visits)
맥 Orion ──GET /api/locations, PUT·GET /api/visits (Bearer 토큰)──▶ 〃
```

| 경로 | 인증 | 설명 |
|---|---|---|
| `POST /owntracks` | Basic, 비밀번호 = `INGEST_TOKEN` | OwnTracks HTTP 모드. 위치(`_type: location`)만 저장, 같은 시각은 중복 저장 안 함 |
| `GET /api/locations?since=<ms>&limit=<n>` | `Bearer API_TOKEN` | 원본 위치, 오래된 것부터 |
| `PUT /api/visits` | `Bearer API_TOKEN` | 머문 곳 `{ visits: [{ id, start, end, lat, lon, name, address, category, semanticType, source }] }` (최대 500개) |
| `GET /api/visits?from=<ms>&to=<ms>` | `Bearer API_TOKEN` | 머문 곳 조회 |
| `GET /health` | 없음 | 상태 확인 (`/healthz`는 Cloud Run이 예약해서 못 씀) |

## 배포

```bash
P=<프로젝트 ID>
gcloud iam service-accounts create timeline-run --project=$P
gcloud projects add-iam-policy-binding $P --member=serviceAccount:timeline-run@$P.iam.gserviceaccount.com --role=roles/datastore.user
gcloud firestore databases create --location=asia-northeast3 --project=$P

# env.yaml (저장소에 넣지 않는다): INGEST_TOKEN: "...", API_TOKEN: "..."
gcloud run deploy timeline --source cloud/timeline --project=$P --region=asia-northeast3 \
  --service-account=timeline-run@$P.iam.gserviceaccount.com --allow-unauthenticated \
  --env-vars-file=env.yaml --memory=256Mi --max-instances=2 --min-instances=0
```

인증은 앱에서 토큰으로 한다 (OwnTracks가 구글 인증을 못 하므로 `--allow-unauthenticated`). 코드만 바꿨을 때는 `gcloud run deploy timeline --source cloud/timeline --project=$P --region=asia-northeast3`.

## 테스트

```bash
cd cloud/timeline && npm install && npm test   # Firestore 대신 메모리 가짜로
```
