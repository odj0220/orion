import "server-only";

import { chatJson } from "@/lib/llm/ollama";
import {
  type DeviceKind,
  getStatus,
  type HomeDevice,
  listDevices,
  sendCommand,
  smartThingsConfigured,
  SmartThingsError,
  value,
} from "@/lib/smarthome/smartthings";

/** 스마트홈 관련일 수 있는 말만 판별을 거친다 (그 외 대화는 지연 없음) */
const MAYBE_HOME = /보일러|난방|커튼|에어컨|냉방|외출\s*모드|세탁기?|빨래|건조기|식기세척기|설거지|티비|TV/i;

const KIND_WORDS: Record<Exclude<DeviceKind, "other">, string> = {
  boiler: "보일러",
  aircon: "에어컨",
  curtain: "커튼",
  washer: "세탁기",
  dryer: "건조기",
  dishwasher: "식기세척기",
  tv: "TV",
};

const PROMPT = `너는 집의 스마트홈 기기 조작을 판별해. 사용자의 말을 보고 JSON으로만 답해.

device: 대상 기기 종류 — boiler(보일러/난방), aircon(에어컨/냉방), curtain(커튼), washer(세탁기/빨래), dryer(건조기), dishwasher(식기세척기/설거지), tv
rooms: 말에 나온 방 이름들 (아래 [방 목록]에서만 고른다). 방을 말하지 않았으면 빈 배열.
action:
- "status": 상태/온도/남은 시간을 물을 때 ("보일러 온도 확인해줘", "세탁 언제 끝나?")
- "on": 켜기 / "off": 끄기
- "open": 커튼 열기 / "close": 커튼 닫기
- "set": 온도를 특정 값으로 ("24도로 맞춰줘") → value에 숫자
- "up" / "down": 온도를 올리거나 내리기 ("좀 더 따뜻하게", "2도 올려줘") → value에 몇 도인지 (말 안 하면 1)
- "away": 보일러 외출 모드 / "heat": 외출 모드 해제(난방)
- "none": 스마트홈 조작이 아닌 말`;

interface HomeIntent {
  device: Exclude<DeviceKind, "other">;
  rooms: string[];
  action: "status" | "on" | "off" | "open" | "close" | "set" | "up" | "down" | "away" | "heat" | "none";
  value?: number | null;
}

function particle(word: string, withBatchim: string, without: string): string {
  const last = word[word.length - 1];
  if (/[a-z]/i.test(last)) return /[lmnr]/i.test(last) ? withBatchim : without; // TV → "티비"를
  if (/[0-9]/.test(last)) return /[013678]/.test(last) ? withBatchim : without; // 1(일)은, 2(이)는
  const code = last.charCodeAt(0) - 0xac00;
  if (code < 0 || code > 11171) return withBatchim;
  return code % 28 ? withBatchim : without;
}

const fmt = (n: unknown) => (typeof n === "number" ? `${Number.isInteger(n) ? n : n.toFixed(1)}도` : "알 수 없음");

function nameOf(d: HomeDevice): string {
  const word = KIND_WORDS[d.kind as keyof typeof KIND_WORDS];
  if (!word) return d.label;
  return d.room ? `${d.room} ${word}` : word;
}

async function describe(d: HomeDevice): Promise<string> {
  const s = await getStatus(d.id);
  const on = value(s, "switch", "switch") === "on";
  switch (d.kind) {
    case "boiler": {
      if (!on) return `${nameOf(d)} 꺼짐, 실내 ${fmt(value(s, "temperatureMeasurement", "temperature"))}`;
      const mode = value(s, "thermostatMode", "thermostatMode");
      return mode === "away"
        ? `${nameOf(d)} 외출 모드, 실내 ${fmt(value(s, "temperatureMeasurement", "temperature"))}`
        : `${d.room || d.label} ${fmt(value(s, "temperatureMeasurement", "temperature"))}, 설정 ${fmt(value(s, "thermostatHeatingSetpoint", "heatingSetpoint"))}`;
    }
    case "aircon": {
      const temp = fmt(value(s, "temperatureMeasurement", "temperature"));
      const humidity = value<number>(s, "relativeHumidityMeasurement", "humidity");
      const extra = humidity ? `, 습도 ${humidity}퍼센트` : "";
      return on
        ? `${nameOf(d)} 켜짐, 설정 ${fmt(value(s, "thermostatCoolingSetpoint", "coolingSetpoint"))}, 실내 ${temp}${extra}`
        : `${nameOf(d)} 꺼짐, 실내 ${temp}${extra}`;
    }
    case "curtain":
      return `${nameOf(d)} ${on ? "열림" : "닫힘"}`;
    case "washer":
    case "dryer":
    case "dishwasher": {
      const cap = { washer: "washerOperatingState", dryer: "dryerOperatingState", dishwasher: "dishwasherOperatingState" }[d.kind];
      const state = value(s, cap, "machineState");
      const done = value<string>(s, cap, "completionTime");
      if (state === "run" && done) {
        const minutes = Math.max(0, Math.round((Date.parse(done) - Date.now()) / 60_000));
        return `${nameOf(d)} 작동 중, ${minutes}분 남음`;
      }
      return `${nameOf(d)} ${state === "pause" ? "일시정지" : "쉬는 중"}`;
    }
    case "tv":
      return `TV ${on ? "켜짐" : "꺼짐"}`;
    default:
      return d.label;
  }
}

function clampTemp(kind: DeviceKind, t: number): number {
  const [min, max] = kind === "aircon" ? [18, 30] : [10, 35];
  return Math.min(max, Math.max(min, Math.round(t * 2) / 2));
}

/** 기기 하나에 명령을 실행하고 결과 문장 조각을 돌려준다 */
async function act(d: HomeDevice, intent: HomeIntent): Promise<string> {
  const name = nameOf(d);
  const { action } = intent;
  if (action === "on" || action === "off") {
    if (d.kind !== "boiler" && d.kind !== "aircon" && d.kind !== "curtain" && d.kind !== "tv") {
      throw new SmartThingsError(`${name}${particle(name, "은", "는")} 켜고 끌 수 없어요`);
    }
    await sendCommand(d.id, "switch", action);
    if (d.kind === "curtain") return `${name}${particle(name, "을", "를")} ${action === "on" ? "열었어요" : "닫았어요"}`;
    return `${name}${particle(name, "을", "를")} ${action === "on" ? "켰어요" : "껐어요"}`;
  }
  if (action === "open" || action === "close") {
    if (d.kind !== "curtain") throw new SmartThingsError(`${name}${particle(name, "은", "는")} 열고 닫을 수 없어요`);
    await sendCommand(d.id, "switch", action === "open" ? "on" : "off"); // 커튼: on=열림 (소유자 확인)
    return `${name}${particle(name, "을", "를")} ${action === "open" ? "열었어요" : "닫았어요"}`;
  }
  if (action === "away" || action === "heat") {
    if (d.kind !== "boiler") throw new SmartThingsError("외출 모드는 보일러만 돼요");
    await sendCommand(d.id, "thermostatMode", "setThermostatMode", [action]);
    return `${name}${particle(name, "을", "를")} ${action === "away" ? "외출 모드로 바꿨어요" : "난방 모드로 바꿨어요"}`;
  }
  // 온도
  if (d.kind !== "boiler" && d.kind !== "aircon") throw new SmartThingsError(`${name}${particle(name, "은", "는")} 온도를 바꿀 수 없어요`);
  const [cap, attr, command] =
    d.kind === "boiler"
      ? ["thermostatHeatingSetpoint", "heatingSetpoint", "setHeatingSetpoint"]
      : ["thermostatCoolingSetpoint", "coolingSetpoint", "setCoolingSetpoint"];
  let target: number;
  if (action === "set") {
    if (typeof intent.value !== "number") throw new SmartThingsError("몇 도로 맞출지 말씀해 주세요");
    target = intent.value;
  } else {
    const current = value<number>(await getStatus(d.id), cap, attr);
    if (typeof current !== "number") throw new SmartThingsError(`${name}의 설정 온도를 알 수 없어요`);
    const step = typeof intent.value === "number" && intent.value > 0 ? intent.value : 1;
    target = current + (action === "up" ? step : -step);
  }
  target = clampTemp(d.kind, target);
  await sendCommand(d.id, cap, command, [target]);
  return `${name}${particle(name, "을", "를")} ${fmt(target)}로 맞췄어요`;
}

/**
 * 스마트홈 요청이면 처리하고 대답 문장을 반환한다. 아니면 null.
 * LLM은 무엇을/어디를만 뽑고, 기기 선택·명령·대답 문장은 코드가 만든다.
 */
/** 낱말 규칙: 스마트홈 기기 이야기일 수 있는지 */
export function mightBeHome(text: string): boolean {
  return MAYBE_HOME.test(text);
}

/** force: 기능 판별(LLM)이 이미 스마트홈으로 골랐으면 낱말 규칙을 건너뛴다 */
export async function handleHomeIntent(text: string, force = false): Promise<string | null> {
  if ((!force && !mightBeHome(text)) || !smartThingsConfigured()) return null;

  try {
    const devices = await listDevices();
    const rooms = [...new Set(devices.map((d) => d.room).filter(Boolean))];
    const intent = await chatJson<HomeIntent>(
      [
        { role: "system", content: PROMPT },
        { role: "user", content: `[방 목록] ${rooms.join(", ")}\n\n[사용자의 말]\n${text}` },
      ],
      {
        type: "object",
        properties: {
          device: { type: "string", enum: Object.keys(KIND_WORDS) },
          rooms: { type: "array", items: { type: "string", enum: rooms } },
          action: { type: "string", enum: ["status", "on", "off", "open", "close", "set", "up", "down", "away", "heat", "none"] },
          value: { type: ["number", "null"] },
        },
        required: ["device", "rooms", "action"],
      },
    );
    console.log("[home]", JSON.stringify(intent));
    // 켜기/끄기는 말에 나온 단어를 우선 (작은 모델이 "TV 고"(=꺼)를 켜기로 읽은 적이 있다)
    if (intent.action === "on" || intent.action === "off" || intent.action === "none") {
      if (/꺼|끄|끌|(?:tv|티비)\s*(?:고|거)\s*[.!?]*$/i.test(text)) intent.action = "off";
      else if (/켜|키|틀어/.test(text)) intent.action = "on";
    }
    if (intent.action === "none") return null;

    // 방 이름은 말에 직접 나온 것을 우선 (작은 모델이 엉뚱한 방을 고르는 것 방지)
    const spokenRooms = rooms.filter((r) => text.replace(/\s+/g, "").includes(r.replace(/\s+/g, "")));
    const wantRooms = spokenRooms.length ? spokenRooms : intent.rooms.filter((r) => rooms.includes(r));
    const ofKind = devices.filter((d) => d.kind === intent.device);
    const targets = wantRooms.length ? ofKind.filter((d) => wantRooms.includes(d.room)) : ofKind;
    const word = KIND_WORDS[intent.device];
    if (targets.length === 0) return `${wantRooms.join(", ")} ${word}${particle(word, "을", "를")} 찾지 못했어요.`;

    if (intent.action === "status") {
      const lines = await Promise.all(targets.map(describe));
      return intent.device === "boiler" && targets.length > 1 ? `보일러는 ${lines.join(", ")}예요.` : `${lines.join(". ")}.`;
    }

    const results = await Promise.allSettled(targets.map((d) => act(d, intent)));
    const ok = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
    const failed = results.flatMap((r) => (r.status === "rejected" ? [r.reason instanceof SmartThingsError ? r.reason.message : "오류가 났어요"] : []));
    return [...ok, ...[...new Set(failed)]].join(". ") + ".";
  } catch (err) {
    console.error("[home]", err);
    return err instanceof SmartThingsError ? err.message : "스마트홈 기기에 연결하지 못했어요.";
  }
}
