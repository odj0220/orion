"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import type { Memory } from "@/types/memory";

async function fetchMemories(): Promise<Memory[] | null> {
  const res = await fetch("/api/memories");
  return res.ok ? (await res.json()).memories : null;
}

export default function MemoryList() {
  const [memories, setMemories] = useState<Memory[] | null>(null);
  const [input, setInput] = useState("");

  async function refresh() {
    const list = await fetchMemories();
    if (list) setMemories(list);
  }

  useEffect(() => {
    let cancelled = false;
    fetchMemories().then((list) => {
      if (!cancelled && list) setMemories(list);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  async function add() {
    const content = input.trim();
    if (!content) return;
    await fetch("/api/memories", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content }),
    });
    setInput("");
    void refresh();
  }

  async function remove(id: number) {
    await fetch(`/api/memories/${id}`, { method: "DELETE" });
    void refresh();
  }

  return (
    <div className="fixed inset-0 mx-auto flex w-full max-w-2xl flex-col">
      <header className="flex items-center gap-2 border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
        <Link href="/" className="rounded-lg px-2 py-1 text-lg hover:bg-zinc-100 dark:hover:bg-zinc-800" aria-label="채팅으로">
          ←
        </Link>
        <h1 className="flex-1 text-lg font-semibold">Orion이 기억하는 것</h1>
      </header>

      <main className="flex-1 overflow-y-auto">
        <p className="px-4 py-3 text-sm text-zinc-500">
          대화 중에 나온 중요한 사실을 Orion이 자동으로 기억해요. 틀린 건 지우고, 직접 추가할 수도 있어요.
        </p>
        {memories?.length === 0 && <p className="p-6 text-center text-zinc-400">아직 기억하는 게 없어요.</p>}
        <ul>
          {memories?.map((m) => (
            <li key={m.id} className="flex items-center border-b border-zinc-100 dark:border-zinc-900">
              <span className="flex-1 px-4 py-3">{m.content}</span>
              <span className="text-xs text-zinc-400">
                {new Date(m.createdAt).toLocaleDateString("ko-KR", { month: "short", day: "numeric" })}
              </span>
              <button
                onClick={() => remove(m.id)}
                className="px-4 py-3 text-zinc-400 hover:text-red-500"
                aria-label="삭제"
              >
                ✕
              </button>
            </li>
          ))}
        </ul>
      </main>

      <footer className="border-t border-zinc-200 p-3 dark:border-zinc-800">
        <div className="flex gap-2">
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) add();
            }}
            placeholder="예: 사용자는 매운 음식을 좋아한다"
            className="flex-1 rounded-xl border border-zinc-300 bg-transparent px-3 py-2 outline-none focus:border-blue-500 dark:border-zinc-700"
          />
          <button
            onClick={add}
            disabled={!input.trim()}
            className="rounded-xl bg-blue-600 px-4 py-2 font-medium text-white hover:bg-blue-700 disabled:opacity-40"
          >
            추가
          </button>
        </div>
      </footer>
    </div>
  );
}
