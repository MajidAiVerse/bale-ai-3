"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import AppShell from "@/components/AppShell";
import { EmptyState, Notice, Spinner, Star } from "@/components/ui";

interface Conversation {
  id: string;
  title: string;
  updatedAt: string;
  lastMessage?: string | null;
}

interface Message {
  id: string;
  conversationId: string;
  direction: "in" | "out";
  status: string;
  content: string;
  createdAt: string;
  error?: string | null;
}

type SendState = "idle" | "sending" | "streaming" | "error";

export default function ChatClient({ userName }: { userName: string }) {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [olderLoading, setOlderLoading] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [input, setInput] = useState("");
  const [state, setState] = useState<SendState>("idle");
  const [error, setError] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [listLoading, setListLoading] = useState(true);

  const abortRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const streamBuffer = useRef("");

  const loadList = useCallback(async () => {
    setListLoading(true);
    try {
      const res = await fetch("/api/conversations", { cache: "no-store" });
      const body = await res.json();
      setConversations(body.conversations ?? []);
    } catch {
      setError("دریافت فهرست گفتگوها ممکن نشد.");
    } finally {
      setListLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const loadMessages = useCallback(async (id: string, before?: string) => {
    const url = `/api/conversations/${id}/messages?limit=50${before ? `&before=${encodeURIComponent(before)}` : ""}`;
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) throw new Error("دریافت پیام‌ها ممکن نشد.");
    const body = await res.json();
    setHasMore(Boolean(body.hasMore));
    setMessages((prev) => (before ? [...(body.messages as Message[]), ...prev] : (body.messages as Message[])));
    return body.messages as Message[];
  }, []);

  useEffect(() => {
    if (!activeId) {
      setMessages([]);
      return;
    }
    void loadMessages(activeId).catch((e) => setError(e.message));
  }, [activeId, loadMessages]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, state]);

  const createConversation = async () => {
    const res = await fetch("/api/conversations", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    if (!res.ok) {
      setError("ساخت گفتگو ممکن نشد.");
      return;
    }
    const body = await res.json();
    setConversations((c) => [body.conversation, ...c]);
    setActiveId(body.conversation.id);
    setMessages([]);
    setError(null);
  };

  const removeConversation = async (id: string) => {
    if (!confirm("این گفتگو و پیام‌های آن حذف شود؟")) return;
    const res = await fetch(`/api/conversations/${id}`, { method: "DELETE" });
    if (!res.ok) {
      setError("حذف گفتگو ممکن نشد.");
      return;
    }
    setConversations((c) => c.filter((x) => x.id !== id));
    if (activeId === id) setActiveId(null);
  };

  const renameConversation = async (id: string) => {
    const res = await fetch(`/api/conversations/${id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: renameValue }),
    });
    if (res.ok) {
      const body = await res.json();
      setConversations((c) => c.map((x) => (x.id === id ? { ...x, title: body.conversation.title } : x)));
    }
    setRenaming(null);
  };

  /** Parses an SSE stream from fetch and applies deltas. */
  const send = async (content: string, opts: { regenerate?: boolean } = {}) => {
    if (!activeId || (!content.trim() && !opts.regenerate)) return;
    setError(null);
    setState("sending");
    streamBuffer.current = "";
    const controller = new AbortController();
    abortRef.current = controller;

    if (!opts.regenerate) {
      const optimistic: Message = {
        id: `tmp-${Date.now()}`,
        conversationId: activeId,
        direction: "in",
        status: "RECEIVED",
        content,
        createdAt: new Date().toISOString(),
      };
      setMessages((m) => [...m, optimistic]);
      setInput("");
    }

    const placeholder: Message = {
      id: `out-${Date.now()}`,
      conversationId: activeId,
      direction: "out",
      status: "PROCESSING",
      content: "",
      createdAt: new Date().toISOString(),
    };
    setMessages((m) => [...m, placeholder]);
    setState("streaming");

    try {
      const res = await fetch(`/api/conversations/${activeId}/messages`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "text/event-stream" },
        body: JSON.stringify({ content, stream: true, regenerate: opts.regenerate }),
        signal: controller.signal,
      });

      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.error || "ارسال پیام ناموفق بود.");
      }
      if (!res.body) throw new Error("پاسخی دریافت نشد.");

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let finalReply: Message | null = null;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const frames = buffer.split("\n\n");
        buffer = frames.pop() ?? "";
        for (const frame of frames) {
          let event = "message";
          let data = "";
          for (const line of frame.split("\n")) {
            if (line.startsWith("event:")) event = line.slice(6).trim();
            else if (line.startsWith("data:")) data += line.slice(5).trim();
          }
          if (!data) continue;
          const parsed = JSON.parse(data);
          if (event === "delta") {
            streamBuffer.current += parsed.delta;
            const snapshot = streamBuffer.current;
            setMessages((m) =>
              m.map((x) => (x.id === placeholder.id ? { ...x, content: snapshot, status: "PROCESSING" } : x)),
            );
          } else if (event === "done") {
            finalReply = parsed.reply as Message;
          } else if (event === "error") {
            finalReply = parsed.reply as Message;
            setError(parsed.message as string);
          } else if (event === "user_message") {
            setMessages((m) => {
              const withoutTmp = m.filter((x) => !x.id.startsWith("tmp-"));
              return [...withoutTmp, parsed as Message];
            });
          }
        }
      }

      setMessages((m) =>
        m.map((x) =>
          x.id === placeholder.id
            ? (finalReply ?? { ...x, status: "FAILED", content: x.content || "پسخی دریافت نشد." })
            : x,
        ),
      );
      setState("idle");
      void loadList();
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        setMessages((m) =>
          m.map((x) =>
            x.id === placeholder.id && !x.content
              ? { ...x, status: "FAILED", content: "پاسخ‌گویی متوقف شد." }
              : x,
          ),
        );
        setState("idle");
        return;
      }
      setMessages((m) =>
        m.map((x) =>
          x.id === placeholder.id
            ? { ...x, status: "FAILED", content: err instanceof Error ? err.message : "خطا در دریافت پاسخ" }
            : x,
        ),
      );
      setError(err instanceof Error ? err.message : "خطا در دریافت پاسخ");
      setState("error");
    } finally {
      abortRef.current = null;
    }
  };

  const stop = () => {
    abortRef.current?.abort();
  };

  const loadOlder = async () => {
    if (!activeId || !messages.length || olderLoading) return;
    setOlderLoading(true);
    try {
      await loadMessages(activeId, messages[0].createdAt);
    } catch {
      /* ignore */
    } finally {
      setOlderLoading(false);
    }
  };

  const lastUser = [...messages].reverse().find((m) => m.direction === "in");
  const lastAssistant = [...messages].reverse().find((m) => m.direction === "out");
  const canRetry = Boolean(lastUser) && lastAssistant?.status === "FAILED" && state === "idle";

  return (
    <AppShell title={`سلام ${userName}`} subtitle="گفتگوی مستقیم با دستیار هوش مصنوعی">
      <div className="grid gap-4 lg:grid-cols-[260px_minmax(0,1fr)]">
        {/* conversation column */}
        <aside className="rounded-2xl bg-kiln p-3 text-cream">
          <button className="btn btn-primary w-full" onClick={createConversation}>
            + گفتگوی تازه
          </button>

          <div className="mt-3 max-h-[60vh] overflow-y-auto">
            {listLoading ? (
              <div className="flex items-center gap-2 px-2 py-4 text-cream/60">
                <Spinner /> <span className="text-[13px]">در حال بارگذاری…</span>
              </div>
            ) : conversations.length === 0 ? (
              <p className="px-2 py-4 text-[13px] leading-relaxed text-cream/60">
                هنوز گفتگویی ندارید. اولین گفتگو را بسازید.
              </p>
            ) : (
              <ul className="space-y-1">
                {conversations.map((c) => (
                  <li key={c.id}>
                    {renaming === c.id ? (
                      <div className="flex gap-1">
                        <input
                          className="field !py-1.5 !text-[13px]"
                          value={renameValue}
                          onChange={(e) => setRenameValue(e.target.value)}
                          onKeyDown={(e) => e.key === "Enter" && renameConversation(c.id)}
                          autoFocus
                        />
                        <button className="btn btn-primary !px-2 !py-1 text-[12px]" onClick={() => renameConversation(c.id)}>
                          ذخیره
                        </button>
                      </div>
                    ) : (
                      <div
                        className={`group flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 transition-colors ${
                          activeId === c.id ? "bg-turq" : "hover:bg-cream/10"
                        }`}
                        onClick={() => setActiveId(c.id)}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[13.5px] font-semibold">{c.title}</div>
                          <div className="truncate text-[11.5px] opacity-60">{c.lastMessage || "بدون پیام"}</div>
                        </div>
                        <div className="hidden shrink-0 gap-1 group-hover:flex">
                          <button
                            aria-label="تغییر نام"
                            className="rounded p-1 text-[11px] hover:bg-cream/20"
                            onClick={(e) => {
                              e.stopPropagation();
                              setRenaming(c.id);
                              setRenameValue(c.title);
                            }}
                          >
                            ✎
                          </button>
                          <button
                            aria-label="حذف"
                            className="rounded p-1 text-[11px] hover:bg-cream/20"
                            onClick={(e) => {
                              e.stopPropagation();
                              void removeConversation(c.id);
                            }}
                          >
                            ✕
                          </button>
                        </div>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </aside>

        {/* reading pane */}
        <section className="card flex min-h-[70vh] flex-col overflow-hidden">
          {!activeId ? (
            <EmptyState
              image="/images/empty-lamp.jpg"
              title="هنوز پاسخی روشن نشده"
              description="یک گفتگوی تازه بسازید و نخستین پیام را بفرستید؛ پاسخ در همین صفحه و در بله دریافت می‌شود."
              action={
                <button className="btn btn-primary" onClick={createConversation}>
                  ساخت گفتگوی تازه
                </button>
              }
            />
          ) : (
            <>
              <div className="flex items-center justify-between border-b border-ink/10 px-5 py-3 dark:border-cream/10">
                <div className="flex items-center gap-2">
                  <span className="text-turq">
                    <Star size={12} />
                  </span>
                  <span className="text-[14px] font-bold">
                    {conversations.find((c) => c.id === activeId)?.title ?? "گفتگو"}
                  </span>
                </div>
                <span className="micro text-stone">کانال وب</span>
              </div>

              <div className="flex-1 overflow-y-auto px-5 py-6">
                {hasMore ? (
                  <div className="mb-4 text-center">
                    <button className="btn btn-ghost !py-1 text-[12px]" onClick={loadOlder} disabled={olderLoading}>
                      {olderLoading ? "در حال بارگذاری…" : "نمایش پیام‌های قبلی"}
                    </button>
                  </div>
                ) : null}

                {messages.length === 0 ? (
                  <p className="py-10 text-center text-[14px] text-stone">
                    نخستین پیام خود را بنویسید تا دستیار پاسخ دهد.
                  </p>
                ) : null}

                <div className="space-y-6">
                  {messages.map((m) =>
                    m.direction === "in" ? (
                      <div key={m.id} className="rise flex justify-start">
                        <div
                          className="max-w-[80%] rounded-xl border-r-2 border-turq bg-turq/8 px-4 py-2.5 text-[14.5px] leading-relaxed"
                          style={{ background: "color-mix(in srgb, #0E7C7B 8%, transparent)" }}
                        >
                          <div className="whitespace-pre-wrap break-words">{m.content}</div>
                          <div className="micro mt-1.5 text-stone tnum">
                            {new Date(m.createdAt).toLocaleTimeString("fa-IR", { hour: "2-digit", minute: "2-digit" })}
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div key={m.id} className="rise">
                        <div className="border-t border-ink/15 pt-3 dark:border-cream/15">
                          <div className="micro mb-1.5 flex items-center gap-2 text-turq">
                            <Star size={10} />
                            دستیار
                            {m.status === "PROCESSING" ? <span className="text-stone">در حال پاسخ‌گویی…</span> : null}
                            {m.status === "FAILED" ? <span className="text-pom">ناموفق</span> : null}
                          </div>
                          <div
                            className={`max-w-[68ch] whitespace-pre-wrap break-words text-[15px] leading-[1.95] ${
                              m.status === "PROCESSING" && !m.content ? "caret" : ""
                            }`}
                          >
                            {m.content}
                          </div>
                          {m.status === "FAILED" ? (
                            <div className="mt-3 max-w-[68ch]">
                              <Notice tone="bad">{m.content}</Notice>
                            </div>
                          ) : null}
                        </div>
                      </div>
                    ),
                  )}
                </div>
                <div ref={bottomRef} />
              </div>

              {error ? (
                <div className="px-5 pb-2">
                  <Notice tone="bad">{error}</Notice>
                </div>
              ) : null}

              <div className="border-t border-ink/10 p-4 dark:border-cream/10">
                <div className="flex items-end gap-2">
                  <textarea
                    className="field min-h-[52px] flex-1 resize-none"
                    placeholder="پیام خود را بنویسید…"
                    value={input}
                    maxLength={8000}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        void send(input);
                      }
                    }}
                  />
                  {state === "streaming" || state === "sending" ? (
                    <button className="btn btn-danger" onClick={stop}>
                      توقف
                    </button>
                  ) : (
                    <button
                      className="btn btn-primary"
                      disabled={!input.trim()}
                      onClick={() => void send(input)}
                    >
                      ارسال
                    </button>
                  )}
                </div>
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                  <span className="micro text-stone tnum">{[...input].length} / 8000</span>
                  {canRetry ? (
                    <button
                      className="btn btn-ghost !py-1 text-[12px]"
                      onClick={() => lastUser && void send(lastUser.content, { regenerate: true })}
                    >
                      تلاش مجدد برای پاسخ
                    </button>
                  ) : null}
                </div>
              </div>
            </>
          )}
        </section>
      </div>
    </AppShell>
  );
}
