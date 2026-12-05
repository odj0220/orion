"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

import type { ChatMessage, Conversation, StoredMessage } from "@/types/chat";

const CURRENT_KEY = "orion.conversationId";

function formatTime(ms: number): string {
  const d = new Date(ms);
  const today = new Date();
  return d.toDateString() === today.toDateString()
    ? d.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleDateString("ko-KR", { month: "short", day: "numeric" });
}

async function fetchConversations(): Promise<Conversation[] | null> {
  const res = await fetch("/api/conversations");
  return res.ok ? (await res.json()).conversations : null;
}

async function fetchMessages(id: number): Promise<ChatMessage[] | null> {
  const res = await fetch(`/api/conversations/${id}`);
  if (!res.ok) return null;
  const { messages } = (await res.json()) as { messages: StoredMessage[] };
  return messages.map(({ role, content }) => ({ role, content }));
}

export default function Chat() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [conversationId, setConversationId] = useState<number | null>(null);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [showList, setShowList] = useState(false);
  const [input, setInput] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  const refreshList = useCallback(async () => {
    const list = await fetchConversations();
    if (list) setConversations(list);
  }, []);

  async function openConversation(id: number) {
    const loaded = await fetchMessages(id);
    if (!loaded) return;
    setMessages(loaded);
    setConversationId(id);
    localStorage.setItem(CURRENT_KEY, String(id));
    setShowList(false);
  }

  // 새로고침해도 보던 대화를 다시 연다
  useEffect(() => {
    let cancelled = false;
    const saved = Number(localStorage.getItem(CURRENT_KEY));
    if (saved) {
      fetchMessages(saved).then((loaded) => {
        if (cancelled) return;
        if (!loaded) {
          localStorage.removeItem(CURRENT_KEY);
          return;
        }
        setMessages(loaded);
        setConversationId(saved);
      });
    }
    fetchConversations().then((list) => {
      if (!cancelled && list) setConversations(list);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  function newConversation() {
    abortRef.current?.abort();
    setMessages([]);
    setConversationId(null);
    localStorage.removeItem(CURRENT_KEY);
    setShowList(false);
  }

  async function removeConversation(id: number) {
    if (!confirm("이 대화를 삭제할까요?")) return;
    await fetch(`/api/conversations/${id}`, { method: "DELETE" });
    if (id === conversationId) newConversation();
    void refreshList();
  }

  async function send() {
    const text = input.trim();
    if (!text || isStreaming) return;

    setMessages((prev) => [...prev, { role: "user", content: text }, { role: "assistant", content: "" }]);
    setInput("");
    setIsStreaming(true);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: text, conversationId }),
        signal: controller.signal,
      });
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);

      const id = Number(res.headers.get("X-Conversation-Id"));
      if (id) {
        setConversationId(id);
        localStorage.setItem(CURRENT_KEY, String(id));
      }

      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        setMessages((prev) => {
          const copy = [...prev];
          const last = copy[copy.length - 1];
          copy[copy.length - 1] = { ...last, content: last.content + value };
          return copy;
        });
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        console.error(err);
        setMessages((prev) => {
          const copy = [...prev];
          copy[copy.length - 1] = { role: "assistant", content: "⚠️ 서버에 연결하지 못했어요." };
          return copy;
        });
      }
    } finally {
      setIsStreaming(false);
      abortRef.current = null;
      void refreshList();
    }
  }

  function stop() {
    abortRef.current?.abort();
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    // 한글 조합 중 Enter는 무시해야 마지막 글자가 두 번 전송되지 않는다.
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send();
    }
  }

  return (
    <div className="fixed inset-0 mx-auto flex w-full max-w-2xl flex-col">
      <header className="flex items-center gap-2 border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
        <button
          onClick={() => {
            setShowList((v) => !v);
            void refreshList();
          }}
          className="rounded-lg px-2 py-1 text-lg hover:bg-zinc-100 dark:hover:bg-zinc-800"
          aria-label="대화 목록"
        >
          ☰
        </button>
        <h1 className="flex-1 text-lg font-semibold">Orion</h1>
        <Link
          href="/reminders"
          className="rounded-lg px-2 py-1 text-lg hover:bg-zinc-100 dark:hover:bg-zinc-800"
          aria-label="알림"
          title="알림"
        >
          ⏰
        </Link>
        <Link
          href="/memories"
          className="rounded-lg px-2 py-1 text-lg hover:bg-zinc-100 dark:hover:bg-zinc-800"
          aria-label="기억 관리"
          title="Orion이 기억하는 것"
        >
          🧠
        </Link>
        <button
          onClick={newConversation}
          className="rounded-lg px-3 py-1 text-sm text-blue-600 hover:bg-zinc-100 dark:hover:bg-zinc-800"
        >
          새 대화
        </button>
      </header>

      {showList && (
        <nav className="absolute inset-x-0 bottom-0 top-[57px] z-10 overflow-y-auto bg-white dark:bg-zinc-950">
          {conversations.length === 0 && <p className="p-6 text-center text-zinc-400">저장된 대화가 없어요.</p>}
          <ul>
            {conversations.map((c) => (
              <li
                key={c.id}
                className={
                  "flex items-center border-b border-zinc-100 dark:border-zinc-900 " +
                  (c.id === conversationId ? "bg-blue-50 dark:bg-zinc-900" : "")
                }
              >
                <button
                  onClick={() => openConversation(c.id)}
                  className="flex min-w-0 flex-1 items-center gap-3 px-4 py-3 text-left"
                >
                  <span aria-label={c.channel === "voice" ? "음성" : "채팅"}>{c.channel === "voice" ? "🎙" : "💬"}</span>
                  <span className="flex-1 truncate">{c.title || "(제목 없음)"}</span>
                  <span className="text-xs text-zinc-400">{formatTime(c.updatedAt)}</span>
                </button>
                <button
                  onClick={() => removeConversation(c.id)}
                  className="px-4 py-3 text-zinc-400 hover:text-red-500"
                  aria-label="삭제"
                >
                  ✕
                </button>
              </li>
            ))}
          </ul>
        </nav>
      )}

      <main className="flex-1 space-y-4 overflow-y-auto px-4 py-6">
        {messages.length === 0 && <p className="mt-20 text-center text-zinc-400">무엇을 도와드릴까요?</p>}
        {messages.map((m, i) => (
          <div key={i} className={m.role === "user" ? "flex justify-end" : "flex justify-start"}>
            <div
              className={
                "max-w-[85%] whitespace-pre-wrap rounded-2xl px-4 py-2 leading-relaxed " +
                (m.role === "user"
                  ? "bg-blue-600 text-white"
                  : "bg-zinc-100 text-zinc-900 dark:bg-zinc-800 dark:text-zinc-100")
              }
            >
              {m.content ? <Linkified text={m.content} /> : isStreaming && i === messages.length - 1 ? "…" : ""}
            </div>
          </div>
        ))}
        <div ref={bottomRef} />
      </main>

      <footer className="border-t border-zinc-200 p-3 dark:border-zinc-800">
        <div className="flex items-end gap-2">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={onKeyDown}
            rows={1}
            placeholder="메시지를 입력하세요 (Shift+Enter 줄바꿈)"
            className="max-h-40 flex-1 resize-none rounded-xl border border-zinc-300 bg-transparent px-3 py-2 outline-none focus:border-blue-500 dark:border-zinc-700"
          />
          {isStreaming ? (
            <button onClick={stop} className="rounded-xl bg-zinc-500 px-4 py-2 font-medium text-white hover:bg-zinc-600">
              중지
            </button>
          ) : (
            <button
              onClick={send}
              disabled={!input.trim()}
              className="rounded-xl bg-blue-600 px-4 py-2 font-medium text-white hover:bg-blue-700 disabled:opacity-40"
            >
              전송
            </button>
          )}
        </div>
      </footer>
    </div>
  );
}

const URL_PATTERN = /(https?:\/\/[^\s]+)/g;

/** 답변 속 주소를 누를 수 있게 — 유튜브 뮤직 링크는 재생 버튼으로 보여준다 */
function Linkified({ text }: { text: string }) {
  return text.split(URL_PATTERN).map((part, i) => {
    if (i % 2 === 0) return part;
    const isMusic = part.startsWith("https://music.youtube.com/");
    return (
      <a
        key={i}
        href={part}
        target="_blank"
        rel="noopener noreferrer"
        className={
          isMusic
            ? "mt-1 inline-block rounded-full bg-red-600 px-3 py-1 text-sm font-medium text-white hover:bg-red-700"
            : "break-all text-blue-600 underline"
        }
      >
        {isMusic ? "▶ 유튜브 뮤직에서 재생" : part}
      </a>
    );
  });
}
