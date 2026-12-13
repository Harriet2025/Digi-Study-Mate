"use client";

import { Check, Mic, PenLine, Square, TriangleAlert, X } from "lucide-react";
import { type ReactNode, useState } from "react";
import { api, ApiError, type TeachBackResult } from "@/lib/api";
import { formatSeconds, useRecorder } from "@/lib/useRecorder";
import { Button, ErrorNote, Spinner } from "@/components/ui";

/**
 * Teach it back: the student explains a lesson step in their own words (out loud or typed),
 * and the AI says what they got right, what they missed and what they got wrong.
 */
export default function TeachBack({
  guideId,
  sectionId,
  topic,
  previous,
  onResult,
}: {
  guideId: string;
  sectionId: number | null;
  topic: string;
  /** The student's last attempt at this step, if any. */
  previous?: TeachBackResult;
  onResult?: (result: TeachBackResult) => void;
}) {
  const [mode, setMode] = useState<"closed" | "choose" | "type">("closed");
  const [text, setText] = useState("");
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<TeachBackResult | null>(null);

  const check = async (answer: string | Blob) => {
    setChecking(true);
    setError(null);
    try {
      const res = await api.teachBack(guideId, sectionId, answer);
      setResult(res);
      setText("");
      setMode("closed");
      onResult?.(res);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't check your explanation. Please try again.");
    } finally {
      setChecking(false);
    }
  };

  const recorder = useRecorder((recording) => void check(recording), 240);
  const recording = recorder.state !== "idle";

  if (result) return <Feedback result={result} onAgain={() => setResult(null)} />;

  return (
    <section className="mt-10 rounded-2xl border border-line bg-canvas p-5 sm:p-6" aria-labelledby={`teach-${sectionId ?? "all"}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-xl">
          <p className="text-xs font-semibold tracking-[0.16em] text-brand-deep uppercase">Teach it back</p>
          <h3 id={`teach-${sectionId ?? "all"}`} className="mt-1 font-display text-xl font-semibold">
            Can you explain “{topic}” in your own words?
          </h3>
          <p className="mt-1 text-sm text-subtle">
            Say it out loud as if you were teaching a classmate. You&apos;ll see what you got right and what you missed.
          </p>
        </div>
        {previous && !recording && !checking && (
          <span className="rounded-full bg-muted px-3 py-1 text-xs font-semibold text-subtle">Last time: {previous.score}/100</span>
        )}
      </div>

      {(error || recorder.hint) && (
        <div className="mt-4">
          <ErrorNote>{error ?? recorder.hint}</ErrorNote>
        </div>
      )}

      {checking ? (
        <p className="mt-5 flex items-center gap-2 text-subtle" aria-live="polite">
          <Spinner className="size-4" /> Checking your explanation…
        </p>
      ) : recording ? (
        <div className="mt-5 flex flex-wrap items-center gap-3" aria-live="polite">
          <span className="flex items-center gap-2 text-subtle">
            <span className="size-2.5 rounded-full bg-red-600 motion-safe:animate-pulse" aria-hidden="true" />
            Listening… <span className="tabular-nums">{formatSeconds(recorder.seconds)}</span>
          </span>
          <Button onClick={recorder.stop} disabled={recorder.state === "starting"} className="bg-red-600 hover:bg-red-700">
            <Square className="size-4 fill-current" aria-hidden="true" /> I&apos;m done, check it
          </Button>
        </div>
      ) : mode === "type" ? (
        <form
          className="mt-5"
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim()) void check(text);
          }}
        >
          <label htmlFor={`teach-text-${sectionId ?? "all"}`} className="sr-only">
            Your explanation
          </label>
          <textarea
            id={`teach-text-${sectionId ?? "all"}`}
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={5}
            maxLength={8000}
            placeholder="Explain it the way you'd explain it to a friend…"
            className="w-full rounded-2xl border border-line bg-canvas px-4 py-3 focus:border-brand focus:outline-none"
          />
          <div className="mt-3 flex flex-wrap gap-2">
            <Button type="submit" disabled={text.trim().split(/\s+/).length < 8}>
              Check my explanation
            </Button>
            <Button variant="ghost" onClick={() => setMode("closed")}>
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <div className="mt-5 flex flex-wrap gap-2">
          <Button onClick={recorder.start}>
            <Mic className="size-4" aria-hidden="true" /> Explain out loud
          </Button>
          <Button variant="secondary" onClick={() => setMode("type")}>
            <PenLine className="size-4" aria-hidden="true" /> Type it instead
          </Button>
        </div>
      )}
    </section>
  );
}

function Feedback({ result, onAgain }: { result: TeachBackResult; onAgain: () => void }) {
  const tone = result.score >= 80 ? "text-success" : result.score >= 50 ? "text-brand" : "text-brand-deep";
  return (
    <section className="mt-10 rounded-2xl border border-line bg-canvas p-5 sm:p-6" aria-live="polite">
      <div className="flex flex-wrap items-center gap-4">
        <p className={`font-display text-5xl font-bold tabular-nums ${tone}`}>
          {result.score}
          <span className="text-lg font-medium text-subtle">/100</span>
        </p>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold tracking-[0.16em] text-brand-deep uppercase">Your explanation of {result.topic}</p>
          <p className="mt-1 font-display text-lg leading-snug font-semibold">{result.verdict}</p>
        </div>
      </div>

      {result.inputMode === "spoken" && (
        <details className="mt-4 text-sm text-subtle">
          <summary className="cursor-pointer font-medium">What we heard</summary>
          <p className="mt-2 rounded-xl bg-muted px-3 py-2">{result.explanation}</p>
        </details>
      )}

      {result.gotRight.length > 0 && (
        <FeedbackList title="What you got right" icon={<Check className="size-4 text-success" aria-hidden="true" />}>
          {result.gotRight.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </FeedbackList>
      )}
      {result.missed.length > 0 && (
        <FeedbackList title="What you missed" icon={<TriangleAlert className="size-4 text-brand" aria-hidden="true" />}>
          {result.missed.map((m) => (
            <li key={m.point}>
              <span className="font-medium">{m.point}</span> <span className="text-subtle">{m.why}</span>
            </li>
          ))}
        </FeedbackList>
      )}
      {result.misconceptions.length > 0 && (
        <FeedbackList title="Not quite right" icon={<X className="size-4 text-brand-deep" aria-hidden="true" />}>
          {result.misconceptions.map((m) => (
            <li key={m.said}>
              You said: “{m.said}”. <span className="font-medium">Actually:</span> {m.actually}
            </li>
          ))}
        </FeedbackList>
      )}

      <div className="mt-6 rounded-2xl bg-muted px-4 py-4">
        <p className="text-sm font-semibold">A clearer way to say it</p>
        <p className="mt-1 leading-relaxed">{result.betterExplanation}</p>
      </div>
      {result.followUp && (
        <div className="mt-3 rounded-2xl bg-ink px-4 py-4 text-canvas">
          <p className="text-xs font-semibold tracking-[0.16em] text-brand-soft uppercase">Think about this next</p>
          <p className="mt-1 font-display text-lg leading-snug">{result.followUp}</p>
        </div>
      )}
      <Button variant="secondary" className="mt-5" onClick={onAgain}>
        Explain it again
      </Button>
    </section>
  );
}

function FeedbackList({ title, icon, children }: { title: string; icon: ReactNode; children: ReactNode }) {
  return (
    <div className="mt-5">
      <p className="flex items-center gap-2 text-sm font-semibold">
        {icon} {title}
      </p>
      <ul className="mt-2 list-disc space-y-1.5 pl-9 leading-relaxed">{children}</ul>
    </div>
  );
}
