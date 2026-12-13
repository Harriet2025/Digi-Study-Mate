"use client";

import { Hand, Mic, PenLine, Square, X } from "lucide-react";
import { useCallback, useEffect, useId, useState } from "react";
import { api, ApiError, type RoomTopicClaim, type ShareTopics } from "@/lib/api";
import { formatSeconds, useRecorder } from "@/lib/useRecorder";
import { Button, ErrorNote, LoadingBlock, Spinner } from "@/components/ui";

/**
 * Split topics: the class shares out the parts of one lesson. Each member takes a part, explains it
 * (out loud or typed), and everyone can read their explanation and the AI's feedback.
 */
export default function SplitTopics({ roomId, shareId, onClose, onChange }: { roomId: string; shareId: string; onClose: () => void; onChange: () => void }) {
  const [data, setData] = useState<ShareTopics | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await api.shareTopics(roomId, shareId));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't load the topics.");
    }
  }, [roomId, shareId]);

  useEffect(() => {
    setData(null);
    load();
  }, [load]);

  const run = async (sectionId: number, action: () => Promise<ShareTopics>) => {
    setBusy(sectionId);
    setError(null);
    try {
      setData(await action());
      onChange();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong.");
    }
    setBusy(null);
  };

  return (
    <section className="rounded-3xl border border-line bg-canvas p-6 sm:p-8" aria-labelledby="split-heading">
      <div className="flex items-start justify-between gap-4">
        <div className="max-w-2xl">
          <p className="text-xs font-semibold tracking-[0.16em] text-brand-deep uppercase">Split topics</p>
          <h2 id="split-heading" className="mt-1 font-display text-2xl font-bold">
            {data?.title ?? "Loading…"}
          </h2>
          <p className="mt-1 text-sm text-subtle">
            Take a part, explain it in your own words, and the whole room can learn from your explanation. You can hold up to{" "}
            {data?.maxClaims ?? 3} parts at a time.
          </p>
        </div>
        <button type="button" onClick={onClose} className="rounded-full p-2 text-subtle hover:bg-muted hover:text-ink" aria-label="Close split topics">
          <X className="size-5" aria-hidden="true" />
        </button>
      </div>

      {error && (
        <div className="mt-4">
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}

      {!data ? (
        <div className="mt-6">
          <LoadingBlock label="Loading the parts of this lesson…" />
        </div>
      ) : (
        <ol className="mt-6 space-y-3">
          {data.topics.map((t, i) => (
            <li key={t.sectionId} className="rounded-2xl border border-line p-4">
              <div className="flex flex-wrap items-center gap-3">
                <span className="grid size-8 shrink-0 place-items-center rounded-full bg-muted font-display text-sm font-bold text-subtle">{i + 1}</span>
                <span className="min-w-0 flex-1 font-medium">{t.title}</span>
                {!t.claim ? (
                  <Button
                    variant="secondary"
                    className="px-3 py-1.5"
                    disabled={busy !== null || data.myClaims >= data.maxClaims}
                    onClick={() => run(t.sectionId, () => api.claimTopic(roomId, shareId, t.sectionId))}
                  >
                    {busy === t.sectionId ? <Spinner className="size-4" /> : <Hand className="size-4" aria-hidden="true" />} I&apos;ll explain this
                  </Button>
                ) : !t.claim.explained ? (
                  <span className="flex items-center gap-3 text-sm text-subtle">
                    {t.claim.isMe ? "You took this" : `${t.claim.name} is on it`}
                    {(t.claim.isMe || data.isOwner) && (
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() => run(t.sectionId, () => api.releaseTopic(roomId, shareId, t.sectionId))}
                        className="font-medium text-subtle underline-offset-2 hover:text-ink hover:underline"
                      >
                        {t.claim.isMe ? "Let it go" : "Free it"}
                      </button>
                    )}
                  </span>
                ) : (
                  <Score claim={t.claim} />
                )}
              </div>
              {t.claim?.isMe && !t.claim.explained && (
                <Explain onSubmit={(answer) => run(t.sectionId, () => api.explainTopic(roomId, shareId, t.sectionId, answer))} checking={busy === t.sectionId} />
              )}
              {t.claim?.explained && <Explained claim={t.claim} />}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function Score({ claim }: { claim: RoomTopicClaim }) {
  const score = claim.score ?? 0;
  const tone = score >= 80 ? "text-success" : score >= 50 ? "text-brand" : "text-brand-deep";
  return (
    <span className="text-sm text-subtle">
      {claim.isMe ? "You" : claim.name} · <span className={`font-display text-base font-bold tabular-nums ${tone}`}>{score}</span>/100
    </span>
  );
}

function Explained({ claim }: { claim: RoomTopicClaim }) {
  return (
    <div className="mt-3 pl-11">
      {claim.verdict && <p className="leading-relaxed">{claim.verdict}</p>}
      <details className="mt-2 text-sm">
        <summary className="cursor-pointer font-medium text-brand-deep">Read the explanation and feedback</summary>
        <div className="mt-3 space-y-3">
          <div>
            <p className="font-semibold">{claim.isMe ? "Your" : `${claim.name}'s`} explanation{claim.inputMode === "spoken" ? " (spoken)" : ""}</p>
            <p className="mt-1 rounded-xl bg-muted px-3 py-2 leading-relaxed">{claim.explanation}</p>
          </div>
          {claim.missed && claim.missed.length > 0 && (
            <div>
              <p className="font-semibold">Also worth knowing</p>
              <ul className="mt-1 list-disc space-y-1 pl-5 leading-relaxed">
                {claim.missed.map((m) => (
                  <li key={m.point}>
                    <span className="font-medium">{m.point}</span> <span className="text-subtle">{m.why}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {claim.misconceptions && claim.misconceptions.length > 0 && (
            <div>
              <p className="font-semibold">Corrections</p>
              <ul className="mt-1 list-disc space-y-1 pl-5 leading-relaxed">
                {claim.misconceptions.map((m) => (
                  <li key={m.said}>
                    “{m.said}”: <span className="font-medium">actually</span> {m.actually}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {claim.betterExplanation && (
            <div className="rounded-xl bg-brand-soft/60 px-3 py-2">
              <p className="font-semibold">A clearer way to say it</p>
              <p className="mt-1 leading-relaxed">{claim.betterExplanation}</p>
            </div>
          )}
        </div>
      </details>
    </div>
  );
}

function Explain({ onSubmit, checking }: { onSubmit: (answer: string | Blob) => void; checking: boolean }) {
  const fieldId = useId();
  const [typing, setTyping] = useState(false);
  const [text, setText] = useState("");
  const recorder = useRecorder((recording) => onSubmit(recording), 240);
  const recording = recorder.state !== "idle";

  if (checking)
    return (
      <p className="mt-3 flex items-center gap-2 pl-11 text-sm text-subtle" aria-live="polite">
        <Spinner className="size-4" /> Checking your explanation…
      </p>
    );

  return (
    <div className="mt-3 pl-11">
      {recorder.hint && <ErrorNote>{recorder.hint}</ErrorNote>}
      {recording ? (
        <div className="flex flex-wrap items-center gap-3" aria-live="polite">
          <span className="flex items-center gap-2 text-sm text-subtle">
            <span className="size-2.5 rounded-full bg-red-600 motion-safe:animate-pulse" aria-hidden="true" />
            Listening… <span className="tabular-nums">{formatSeconds(recorder.seconds)}</span>
          </span>
          <Button onClick={recorder.stop} disabled={recorder.state === "starting"} className="bg-red-600 px-3 py-1.5 hover:bg-red-700">
            <Square className="size-4 fill-current" aria-hidden="true" /> Done
          </Button>
        </div>
      ) : typing ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim()) onSubmit(text);
          }}
        >
          <label className="sr-only" htmlFor={fieldId}>
            Your explanation
          </label>
          <textarea
            id={fieldId}
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={4}
            maxLength={8000}
            placeholder="Explain it the way you'd explain it to the class…"
            className="w-full rounded-2xl border border-line bg-canvas px-4 py-3 text-sm focus:border-brand focus:outline-none"
          />
          <div className="mt-2 flex gap-2">
            <Button type="submit" className="px-3 py-1.5" disabled={text.trim().split(/\s+/).length < 8}>
              Share my explanation
            </Button>
            <Button variant="ghost" className="px-3 py-1.5" onClick={() => setTyping(false)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button className="px-3 py-1.5" onClick={recorder.start}>
            <Mic className="size-4" aria-hidden="true" /> Explain out loud
          </Button>
          <Button variant="secondary" className="px-3 py-1.5" onClick={() => setTyping(true)}>
            <PenLine className="size-4" aria-hidden="true" /> Type it
          </Button>
        </div>
      )}
    </div>
  );
}
