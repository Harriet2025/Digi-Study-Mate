"use client";

import { useEffect, useRef, useState } from "react";
import { Mic, Square } from "lucide-react";
import { api, ApiError, type ChatMessage, type GuideDetail } from "@/lib/api";
import { formatSeconds, useRecorder } from "@/lib/useRecorder";
import { ErrorNote, Spinner } from "@/components/ui";
import Markdown from "./Markdown";

const SUGGESTIONS = [
  "Explain the hardest idea in this lesson more simply",
  "Give me a real-world example",
  "Draw a diagram of how these ideas connect",
  "Quiz me with one question",
  "What's most likely to come up in an exam?",
];

/** Chat with a tutor that explains beyond the student's notes (and searches the web), following how they ask to be answered. */
/** `onAnswered` keeps the conversation in the parent, so it is still there after switching tabs and back. */
export default function AskTab({ guide, onAnswered }: { guide: GuideDetail; onAnswered?: (question: ChatMessage, answer: ChatMessage) => void }) {
  const [messages, setMessages] = useState<ChatMessage[]>(guide.messages);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [transcribing, setTranscribing] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const unit = "p.";

  // A spoken question is turned into text and sent like a typed one.
  const recorder = useRecorder(async (recording) => {
    setTranscribing(true);
    setError(null);
    try {
      const { text } = await api.transcribe(guide.guideId, recording);
      await send(text);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't understand that recording. Try again or type your question.");
    } finally {
      setTranscribing(false);
    }
  }, 120);
  const recording = recorder.state !== "idle";

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length, sending]);

  const send = async (text: string) => {
    const message = text.trim();
    if (!message || sending) return;
    setSending(true);
    setError(null);
    setDraft("");
    const pending: ChatMessage = { id: -Date.now(), role: "user", content: message, pages: [], sources: [], createdAt: new Date().toISOString() };
    setMessages((m) => [...m, pending]);
    try {
      const { question, answer } = await api.askTutor(guide.guideId, message);
      setMessages((m) => [...m.filter((x) => x.id !== pending.id), question, answer]);
      onAnswered?.(question, answer);
    } catch (err) {
      setMessages((m) => m.filter((x) => x.id !== pending.id));
      setDraft(message);
      setError(err instanceof ApiError ? err.message : "Couldn't get an answer. Please try again.");
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="mx-auto flex max-w-3xl flex-col">
      {messages.length === 0 && (
        <div className="rounded-2xl bg-ink p-6 text-canvas sm:p-8">
          <p className="text-xs font-semibold tracking-[0.16em] text-brand-soft uppercase">Your tutor</p>
          <h2 className="mt-2 font-display text-2xl font-semibold">Ask anything about “{guide.title}”</h2>
          <p className="mt-2 text-canvas/75">
            Your tutor explains things fully, in its own words, going beyond your notes, and looks things up online when that
            helps. Say how you want it: simpler, shorter, step by step, with examples, or no tables.
          </p>
        </div>
      )}

      <div className="mt-6 space-y-5" aria-live="polite">
        {messages.map((m) =>
          m.role === "user" ? (
            <div key={m.id} className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-md bg-ink px-5 py-3 text-canvas">
              {m.content}
            </div>
          ) : (
            <div key={m.id} className="flex gap-3">
              <span className="mt-1 grid size-9 shrink-0 place-items-center rounded-full bg-brand font-display text-sm font-semibold text-white" aria-hidden="true">
                S
              </span>
              <div className="min-w-0 flex-1 rounded-2xl rounded-tl-md border border-line bg-canvas px-5 py-4">
                <Markdown>{m.content}</Markdown>
                {m.pages.length > 0 && (
                  <p className="mt-3 text-xs text-subtle">
                    Related pages in your notes: {m.pages.map((p) => `${unit} ${p}`).join(", ")}
                  </p>
                )}
                {(m.sources ?? []).length > 0 && (
                  <div className="mt-2 text-xs text-subtle">
                    <p>Looked up online:</p>
                    <ol className="mt-1 space-y-0.5">
                      {m.sources.map((s, i) => (
                        <li key={s.url} className="truncate">
                          {i + 1}.{" "}
                          <a href={s.url} target="_blank" rel="noopener noreferrer" className="font-medium text-brand-deep underline-offset-4 hover:underline">
                            {s.title}
                          </a>
                        </li>
                      ))}
                    </ol>
                  </div>
                )}
              </div>
            </div>
          ),
        )}
        {sending && (
          <div className="flex items-center gap-3 text-subtle">
            <span className="grid size-9 place-items-center rounded-full bg-brand-soft text-brand-deep">
              <Spinner className="size-4" />
            </span>
            Thinking it through…
          </div>
        )}
        <div ref={endRef} />
      </div>

      {(error || recorder.hint) && (
        <div className="mt-4">
          <ErrorNote>{error ?? recorder.hint}</ErrorNote>
        </div>
      )}

      <div className="mt-6 flex flex-wrap gap-2">
        {SUGGESTIONS.map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => send(s)}
            disabled={sending}
            className="rounded-full border border-line bg-canvas px-3.5 py-1.5 text-sm text-ink transition hover:border-brand/50 hover:bg-muted disabled:opacity-50"
          >
            {s}
          </button>
        ))}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          send(draft);
        }}
        className="sticky bottom-4 mt-4 flex items-end gap-2 rounded-2xl border border-line bg-white p-2 shadow-lg"
      >
        {recording || transcribing ? (
          <p className="flex min-h-12 flex-1 items-center gap-2 px-3 py-3 text-subtle" aria-live="polite">
            {transcribing ? (
              <>
                <Spinner className="size-4" /> Turning your voice into text…
              </>
            ) : (
              <>
                <span className="size-2.5 rounded-full bg-red-600 motion-safe:animate-pulse" aria-hidden="true" />
                Listening… <span className="tabular-nums">{formatSeconds(recorder.seconds)}</span>
                <span className="hidden sm:inline">· tap stop when you&apos;re done</span>
              </>
            )}
          </p>
        ) : (
          <>
            <label htmlFor="ask" className="sr-only">
              Your question
            </label>
            <textarea
              id="ask"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  send(draft);
                }
              }}
              rows={1}
              maxLength={2000}
              placeholder="Ask a question, or tap the mic and say it…"
              className="max-h-40 min-h-12 flex-1 resize-none bg-transparent px-3 py-3 focus:outline-none"
            />
          </>
        )}
        <button
          type="button"
          onClick={recording ? recorder.stop : recorder.start}
          disabled={sending || transcribing || recorder.state === "starting"}
          aria-label={recording ? "Stop and send your spoken question" : "Ask by voice"}
          title={recording ? "Stop and send" : "Ask by voice"}
          className={`grid size-12 shrink-0 place-items-center rounded-full transition disabled:opacity-40 ${
            recording ? "bg-red-600 text-white hover:bg-red-700" : "text-brand-deep hover:bg-muted"
          }`}
        >
          {recording ? <Square className="size-4 fill-current" aria-hidden="true" /> : <Mic className="size-5" aria-hidden="true" />}
        </button>
        <button
          type="submit"
          disabled={sending || recording || transcribing || !draft.trim()}
          aria-label="Send question"
          className="grid size-12 shrink-0 place-items-center rounded-full bg-brand text-white transition hover:bg-brand-deep disabled:opacity-40"
        >
          <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M5 12h14M13 6l6 6-6 6" />
          </svg>
        </button>
      </form>
    </div>
  );
}
