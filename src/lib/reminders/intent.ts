import "server-only";

import { chatJson } from "@/lib/llm/ollama";
import { cancelReminder, createReminder, listUpcoming } from "@/lib/reminders/store";
import { calendarContext, formatDue, resolveDue, weekdayDate, type WhenSpec } from "@/lib/reminders/time";
import type { Reminder } from "@/types/reminder";

/** 알림/일정 관련일 수 있는 말만 LLM 판별을 거친다 (그 외 대화는 지연 없음) */
// "알람"도 알림으로 처리한다 (폰이 그 시각에 말로 알려준다). 예전엔 빠져 있어 "7시에 알람 맞춰줘"가 잡담으로 갔다 (2026-12-06)
const MAYBE_REMINDER =
  /알려\s*줘|알려\s*주|알림|알람|리마인|깨워|일정|스케줄|잊지\s*않게|까먹지\s*않게|취소|지워\s*줘|뭐\s*있(어|지|나)/;

const PROMPT = `너는 개인 비서의 알림(리마인더) 담당이야. 사용자의 말을 보고 JSON으로만 답해.

action:
- "create": 사용자가 특정 시간에 알려달라고(또는 일정을 추가하거나 알람을 맞춰 달라고) 명확히 요청할 때
- "list": 앞으로의 알림이나 일정을 물어볼 때 (예: "오늘 일정 뭐 있어?", "알림 뭐 있지?")
- "cancel": 등록된 알림을 취소/삭제해 달라고 할 때
- "none": 그 외 (그냥 사실을 말하거나 질문, 잡담)

create일 때:
- title: 알릴 내용을 짧은 명사구로 (예: "치과 가기", "빨래 꺼내기", "엄마한테 전화"). 내용 없이 알람만 맞춰 달라거나 깨워 달라면 "알람"
- when.relative_minutes: "30분 뒤", "2시간 후"처럼 지금부터의 시간이면 분으로 (2시간 → 120)
- 아니면 when.date(아래 달력에서 고른 YYYY-MM-DD)와 when.time(24시간제 HH:MM)
- 날짜 말이 없으면 date는 비워. "오후 3시" → "15:00", "아침 7시" → "07:00", "밤 10시" → "22:00"
- 오전/오후 말이 없으면 상식적으로 판단해 (예: "3시에 회의" → 15:00, "7시에 깨워줘" → 07:00)

cancel일 때: cancel_target에 취소할 알림의 내용을 짧게 (예: "치과 알림 취소해줘" → "치과"). 전부 취소하라면 cancel_all을 true로.`;

const SCHEMA = {
  type: "object",
  properties: {
    action: { type: "string", enum: ["create", "list", "cancel", "none"] },
    title: { type: "string" },
    when: {
      type: "object",
      properties: {
        relative_minutes: { type: ["integer", "null"] },
        date: { type: ["string", "null"] },
        time: { type: ["string", "null"] },
      },
    },
    cancel_target: { type: "string" },
    cancel_all: { type: "boolean" },
  },
  required: ["action"],
};

interface IntentResult {
  action: "create" | "list" | "cancel" | "none";
  title?: string;
  when?: WhenSpec;
  cancel_target?: string;
  cancel_all?: boolean;
}

/** 두 글자 묶음(bigram)이 얼마나 겹치는지로 취소 대상을 고른다 */
function bigrams(text: string): Set<string> {
  const t = text.replace(/\s+/g, "");
  const set = new Set<string>();
  for (let i = 0; i < t.length - 1; i++) set.add(t.slice(i, i + 2));
  if (t.length === 1) set.add(t);
  return set;
}

function matchReminders(target: string, reminders: Reminder[]): Reminder[] {
  const want = bigrams(target.replace(/알림|일정|취소/g, ""));
  if (want.size === 0) return [];
  const scored = reminders.map((r) => {
    const have = bigrams(r.title);
    let shared = 0;
    want.forEach((b) => have.has(b) && shared++);
    return { r, score: shared / want.size };
  });
  const best = Math.max(0, ...scored.map((s) => s.score));
  return best >= 0.5 ? scored.filter((s) => s.score === best).map((s) => s.r) : [];
}

/**
 * 알림 관련 요청이면 처리하고 사용자에게 할 대답을 반환한다. 아니면 null (평소처럼 LLM이 대답).
 * 대답은 시간이 틀리지 않도록 LLM이 아니라 여기서 문장으로 만든다.
 */
/** 알림 판별(LLM)을 거칠 만한 말인지 */
export function mightBeReminder(text: string): boolean {
  return MAYBE_REMINDER.test(text);
}

export async function handleReminderIntent(text: string, now = new Date()): Promise<string | null> {
  if (!mightBeReminder(text)) return null;

  const upcoming = listUpcoming(20);
  const upcomingList = upcoming.length
    ? upcoming.map((r) => `${r.id}: ${formatDue(r.dueAt, now)} — ${r.title}`).join("\n")
    : "(없음)";

  const intent = await chatJson<IntentResult>(
    [
      { role: "system", content: PROMPT },
      {
        role: "user",
        content: `${calendarContext(now)}\n\n[등록된 알림]\n${upcomingList}\n\n[사용자의 말]\n${text}`,
      },
    ],
    SCHEMA,
  );
  console.log("[reminder]", JSON.stringify(intent));

  switch (intent.action) {
    case "create": {
      const title = intent.title?.trim();
      const when = { ...intent.when, date: weekdayDate(text, now) ?? intent.when?.date };
      const due = resolveDue(when, now);
      if (!title || due === null) return "언제, 무엇을 알려드릴지 다시 한번 말씀해 주시겠어요?";
      if (due <= now.getTime()) return "이미 지난 시간이에요. 시간을 다시 말씀해 주세요.";
      createReminder(title, due);
      if (isPlainAlarm(title)) return `네, ${formatDue(due, now)}에 알람 맞춰 둘게요.`;
      return `네, ${formatDue(due, now)}에 ${title} 알려드릴게요.`;
    }
    case "list": {
      if (upcoming.length === 0) return "등록된 알림이 없어요.";
      const items = upcoming.slice(0, 5).map((r) => `${formatDue(r.dueAt, now)} ${r.title}`);
      const more = upcoming.length > 5 ? ` 외에 ${upcoming.length - 5}개가 더 있어요.` : "";
      return `알림이 ${upcoming.length}개 있어요. ${items.join(", ")}.${more}`;
    }
    case "cancel": {
      const targets = intent.cancel_all ? upcoming : matchReminders(intent.cancel_target ?? "", upcoming);
      const cancelled = targets.filter((r) => cancelReminder(r.id));
      if (cancelled.length === 0) return "취소할 알림을 찾지 못했어요. 어떤 알림인지 다시 말씀해 주세요.";
      if (intent.cancel_all) return `알림 ${cancelled.length}개를 모두 취소했어요.`;
      return `${cancelled.map((r) => `${formatDue(r.dueAt, now)} ${r.title}`).join(", ")} 알림을 취소했어요.`;
    }
    default:
      return null;
  }
}

/** 내용 없이 맞춘 알람 ("7시에 알람 맞춰줘", "깨워줘") */
function isPlainAlarm(title: string): boolean {
  return /^(?:알람|기상|깨우기)$/.test(title.replace(/\s/g, ""));
}

/** 시간이 된 알림을 폰이 말할 문장 */
export function reminderSpeech(title: string, dueAt: number, now = new Date()): string {
  const lateMinutes = Math.round((now.getTime() - dueAt) / 60_000);
  if (isPlainAlarm(title)) {
    return lateMinutes >= 10 ? `${formatDue(dueAt, now)}에 맞춘 알람이에요.` : `알람이에요. ${formatDue(dueAt, now)} 됐어요.`;
  }
  return lateMinutes >= 10
    ? `${formatDue(dueAt, now)}에 알려드리기로 한 알림이에요. ${title}.`
    : `알림이에요. ${title}, 잊지 마세요.`;
}
