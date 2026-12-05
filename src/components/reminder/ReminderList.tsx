"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import type { Reminder } from "@/types/reminder";

interface Lists {
  upcoming: Reminder[];
  past: Reminder[];
}

async function fetchReminders(): Promise<Lists | null> {
  const res = await fetch("/api/reminders");
  return res.ok ? res.json() : null;
}

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

function formatWhen(ms: number): string {
  const d = new Date(ms);
  const time = d.toLocaleTimeString("ko-KR", { hour: "numeric", minute: "2-digit" });
  return `${d.getMonth() + 1}/${d.getDate()} (${WEEKDAYS[d.getDay()]}) ${time}`;
}

export default function ReminderList() {
  const [lists, setLists] = useState<Lists | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = () =>
      fetchReminders().then((data) => {
        if (!cancelled && data) setLists(data);
      });
    load();
    const timer = setInterval(load, 30_000); // 알림이 울리면 목록도 갱신
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  async function cancel(id: number) {
    await fetch(`/api/reminders/${id}`, { method: "DELETE" });
    const data = await fetchReminders();
    if (data) setLists(data);
  }

  return (
    <div className="fixed inset-0 mx-auto flex w-full max-w-2xl flex-col">
      <header className="flex items-center gap-2 border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
        <Link href="/" className="rounded-lg px-2 py-1 text-lg hover:bg-zinc-100 dark:hover:bg-zinc-800" aria-label="채팅으로">
          ←
        </Link>
        <h1 className="flex-1 text-lg font-semibold">알림</h1>
      </header>

      <main className="flex-1 overflow-y-auto">
        <p className="px-4 py-3 text-sm text-zinc-500">
          채팅이나 음성으로 &ldquo;내일 오후 3시에 치과 알려줘&rdquo;처럼 말하면 등록돼요. 시간이 되면 폰이 말로 알려줘요.
        </p>

        <h2 className="px-4 pb-1 pt-3 text-xs font-semibold text-zinc-400">예정</h2>
        {lists?.upcoming.length === 0 && <p className="px-4 py-3 text-zinc-400">예정된 알림이 없어요.</p>}
        <ul>
          {lists?.upcoming.map((r) => (
            <li key={r.id} className="flex items-center border-b border-zinc-100 dark:border-zinc-900">
              <span className="w-40 shrink-0 px-4 py-3 text-sm text-blue-600">{formatWhen(r.dueAt)}</span>
              <span className="flex-1 py-3">{r.title}</span>
              <button
                onClick={() => cancel(r.id)}
                className="px-4 py-3 text-zinc-400 hover:text-red-500"
                aria-label="취소"
              >
                ✕
              </button>
            </li>
          ))}
        </ul>

        {!!lists?.past.length && (
          <>
            <h2 className="px-4 pb-1 pt-6 text-xs font-semibold text-zinc-400">지난 알림</h2>
            <ul>
              {lists.past.map((r) => (
                <li key={r.id} className="flex items-center border-b border-zinc-100 text-zinc-400 dark:border-zinc-900">
                  <span className="w-40 shrink-0 px-4 py-3 text-sm">{formatWhen(r.dueAt)}</span>
                  <span className={"flex-1 py-3 " + (r.cancelledAt ? "line-through" : "")}>{r.title}</span>
                  <span className="px-4 text-xs">{r.cancelledAt ? "취소됨" : "알림 완료"}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </main>
    </div>
  );
}
