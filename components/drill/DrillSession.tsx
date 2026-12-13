"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { api, ApiError, type Drill, type DrillQuestion, type Flashcard, type Rating, type Streak } from "@/lib/api";
import { formatSeconds } from "@/lib/useRecorder";
import { Button, EmptyState, ErrorNote, Icons, LinkButton, LoadingBlock, PageHeader, ProgressBar } from "@/components/ui";
import StreakFlame from "@/components/streak/StreakFlame";
import { announceStreak } from "@/components/streak/StreakBadge";

type Item = { kind: "card"; card: Flashcard } | { kind: "question"; question: DrillQuestion };

const RATINGS: { rating: Rating; label: string; style: string }[] = [
  { rating: "again", label: "Forgot", style: "border-brand/40 hover:bg-brand-soft" },
  { rating: "hard", label: "Hard", style: "border-line hover:bg-muted" },
  { rating: "good", label: "Got it", style: "border-success/50 hover:bg-success-soft" },
  { rating: "easy", label: "Easy", style: "border-success hover:bg-success-soft" },
];

const DAY_LETTERS = ["S", "M", "T", "W", "T", "F", "S"];

/** Two cards, then a question, and so on, so the drill doesn't feel like one long list. */
function mix(drill: Drill): Item[] {
  const cards = drill.cards.map((card) => ({ kind: "card", card }) as Item);
  const questions = drill.questions.map((question) => ({ kind: "question", question }) as Item);
  const items: Item[] = [];
  while (cards.length || questions.length) {
    items.push(...cards.splice(0, 2));
    if (questions.length) items.push(questions.shift()!);
  }
  return items;
}

/** Today's ten-minute drill: flashcards and quick questions from the student's own lessons, then the streak flame. */
export default function DrillSession() {
  const [drill, setDrill] = useState<Drill | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [phase, setPhase] = useState<"intro" | "running" | "done">("intro");
  const [index, setIndex] = useState(0);
  const [startedAt, setStartedAt] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [tally, setTally] = useState({ cards: 0, questions: 0, correct: 0 });
  const [result, setResult] = useState<{ streak: Streak; milestone: number | null } | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setDrill(await api.drill());
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't load today's drill.");
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const items = useMemo(() => (drill ? mix(drill) : []), [drill]);

  useEffect(() => {
    if (phase !== "running") return;
    const timer = window.setInterval(() => setElapsed(Math.floor((Date.now() - startedAt) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, [phase, startedAt]);

  const finish = useCallback(
    async (final: typeof tally) => {
      setPhase("done");
      try {
        const res = await api.completeDrill(final);
        setResult(res);
        announceStreak(res.streak);
      } catch (err) {
        setError(err instanceof ApiError ? err.message : "Couldn't save today's drill.");
      }
    },
    [],
  );

  const next = (update: Partial<typeof tally>) => {
    const final = {
      cards: tally.cards + (update.cards ?? 0),
      questions: tally.questions + (update.questions ?? 0),
      correct: tally.correct + (update.correct ?? 0),
    };
    setTally(final);
    if (index + 1 >= items.length) void finish(final);
    else setIndex(index + 1);
  };

  if (error && !drill) return <ErrorNote onRetry={load}>{error}</ErrorNote>;
  if (!drill) return <LoadingBlock label="Getting today's drill ready…" />;

  if (items.length === 0) {
    return (
      <>
        <Header streak={drill.streak} />
        <EmptyState icon={Icons.cards} title="Nothing to drill yet" action={<LinkButton href="/upload">Study your first notes</LinkButton>}>
          Your daily drill is made from your own lessons. Make one, and tomorrow you&apos;ll have cards and questions waiting.
        </EmptyState>
      </>
    );
  }

  if (phase === "intro") {
    const done = drill.streak.drillDoneToday;
    return (
      <>
        <Header streak={drill.streak} />
        <div className="rounded-3xl bg-ink px-6 py-10 text-center text-canvas sm:px-10">
          <StreakFlame lit={drill.streak.activeToday} className="mx-auto size-24" />
          <p className="mt-3 font-display text-5xl font-bold">{drill.streak.current}</p>
          <p className="text-canvas/75">day streak</p>
          <WeekRow streak={drill.streak} dark />
          <p className="mx-auto mt-6 max-w-sm text-canvas/80">
            {done
              ? "You've done today's drill. Go again if you like. Your streak is safe until tomorrow."
              : drill.streak.current > 0
                ? "Do today's drill to keep your flame burning."
                : "Finish today's drill to light your first flame."}
          </p>
          <p className="mt-6 text-sm text-canvas/70">
            {drill.cards.length} flashcard{drill.cards.length === 1 ? "" : "s"} · {drill.questions.length} question
            {drill.questions.length === 1 ? "" : "s"} · about {drill.minutes} minutes
          </p>
          <Button
            className="mt-4 px-8 py-3 text-base"
            onClick={() => {
              setStartedAt(Date.now());
              setPhase("running");
            }}
          >
            {done ? "Practise again" : "Start today's drill"}
          </Button>
        </div>
      </>
    );
  }

  if (phase === "done") {
    const streak = result?.streak ?? drill.streak;
    return (
      <div className="rounded-3xl bg-ink px-6 py-12 text-center text-canvas sm:px-10" aria-live="polite">
        {result ? (
          <>
            <StreakFlame lit className="mx-auto size-32" burst />
            <p className="mt-4 font-display text-6xl font-bold">{streak.current}</p>
            <p className="text-lg text-canvas/80">day streak!</p>
            {result.milestone && (
              <p className="mx-auto mt-4 w-fit rounded-full bg-flame px-4 py-1.5 text-sm font-bold text-ink">
                🎉 {result.milestone} days in a row. Keep it going!
              </p>
            )}
            <WeekRow streak={streak} dark />
            <div className="mx-auto mt-8 grid max-w-sm grid-cols-3 gap-2">
              <Stat value={tally.cards} label="cards" />
              <Stat value={`${tally.correct}/${tally.questions}`} label="questions right" />
              <Stat value={formatSeconds(elapsed)} label="time" />
            </div>
            <p className="mx-auto mt-6 max-w-sm text-canvas/75">
              {streak.nextMilestone
                ? `Come back tomorrow. ${streak.nextMilestone - streak.current} more day${streak.nextMilestone - streak.current === 1 ? "" : "s"} to reach ${streak.nextMilestone}.`
                : "Come back tomorrow to keep your flame burning."}
            </p>
          </>
        ) : error ? (
          <ErrorNote onRetry={() => void finish(tally)}>{error}</ErrorNote>
        ) : (
          <p className="py-10 text-canvas/75">Saving your drill…</p>
        )}
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <LinkButton href="/library">Back to my library</LinkButton>
          <LinkButton href="/progress" variant="secondary">
            See my progress
          </LinkButton>
        </div>
      </div>
    );
  }

  const item = items[index]!;
  return (
    <>
      <div className="mb-3 flex items-center justify-between gap-4 text-sm text-subtle">
        <span>
          {index + 1} of {items.length}
        </span>
        <span className="tabular-nums">
          {formatSeconds(elapsed)} / {drill.minutes}:00
        </span>
      </div>
      <ProgressBar value={(index / items.length) * 100} />
      <div className="mt-8">
        {item.kind === "card" ? (
          <CardStep key={`c${item.card.id}`} card={item.card} onRated={() => next({ cards: 1 })} />
        ) : (
          <QuestionStep key={`q${item.question.id}`} question={item.question} onAnswered={(right) => next({ questions: 1, correct: right ? 1 : 0 })} />
        )}
      </div>
    </>
  );
}

function Header({ streak }: { streak: Streak }) {
  return (
    <div className="mb-8">
      <PageHeader
        eyebrow="Daily drill"
        title="Ten minutes a day"
        description="Flashcards and quick questions from your own lessons. A little every day is how things stick for the exam."
      />
      {streak.longest > 0 && <p className="mt-3 text-sm text-subtle">Longest streak: {streak.longest} days</p>}
    </div>
  );
}

function WeekRow({ streak, dark = false }: { streak: Streak; dark?: boolean }) {
  return (
    <ol className="mx-auto mt-6 flex max-w-xs justify-between" aria-label="The last 7 days">
      {streak.week.map((d, i) => {
        const day = new Date(`${d.date}T12:00:00`);
        const today = i === streak.week.length - 1;
        return (
          <li key={d.date} className="flex flex-col items-center gap-1">
            <StreakFlame lit={d.active} className="size-7" />
            <span className={`text-xs ${today ? "font-bold" : ""} ${dark ? "text-canvas/70" : "text-subtle"}`}>
              {today ? "Today" : DAY_LETTERS[day.getDay()]}
            </span>
            <span className="sr-only">{d.active ? "studied" : "not studied"}</span>
          </li>
        );
      })}
    </ol>
  );
}

function Stat({ value, label }: { value: string | number; label: string }) {
  return (
    <div className="rounded-2xl bg-canvas/10 px-2 py-3">
      <p className="font-display text-2xl font-semibold tabular-nums">{value}</p>
      <p className="text-xs text-canvas/70">{label}</p>
    </div>
  );
}

function CardStep({ card, onRated }: { card: Flashcard; onRated: () => void }) {
  const [flipped, setFlipped] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const rate = async (rating: Rating) => {
    setBusy(true);
    setError(null);
    try {
      await api.reviewCard(card.id, rating);
      onRated();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't save that. Try again.");
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="rounded-3xl border border-line bg-canvas p-6 sm:p-8">
        <p className="text-xs font-semibold tracking-[0.16em] text-brand-deep uppercase">Flashcard{card.lessonTitle ? ` · ${card.lessonTitle}` : ""}</p>
        <p className="mt-3 font-display text-2xl leading-snug font-semibold">{card.front}</p>
        {flipped && <p className="mt-6 border-t border-line pt-5 text-lg leading-relaxed">{card.back}</p>}
      </div>
      {error && (
        <div className="mt-4">
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}
      <div className="mt-5">
        {!flipped ? (
          <Button variant="dark" className="w-full py-3.5 text-base" onClick={() => setFlipped(true)}>
            Think of the answer, then show it
          </Button>
        ) : (
          <div>
            <p className="mb-2 text-center text-sm text-subtle">How well did you remember?</p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {RATINGS.map((r) => (
                <button
                  key={r.rating}
                  type="button"
                  disabled={busy}
                  onClick={() => rate(r.rating)}
                  className={`rounded-2xl border-2 bg-canvas px-3 py-3 font-semibold transition disabled:opacity-50 ${r.style}`}
                >
                  {r.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function QuestionStep({ question, onAnswered }: { question: DrillQuestion; onAnswered: (right: boolean) => void }) {
  const [chosen, setChosen] = useState<number | null>(null);
  const answered = chosen !== null;
  const right = chosen === question.correctIndex;

  return (
    <div>
      <div className="rounded-3xl border border-line bg-canvas p-6 sm:p-8">
        <p className="text-xs font-semibold tracking-[0.16em] text-brand-deep uppercase">Quick question · {question.lessonTitle}</p>
        <p className="mt-3 font-display text-2xl leading-snug font-semibold">{question.question}</p>
        <div className="mt-6 grid gap-2">
          {question.options.map((option, i) => {
            const isCorrect = i === question.correctIndex;
            const style = !answered
              ? "border-line hover:border-brand/50 hover:bg-muted"
              : isCorrect
                ? "border-success bg-success-soft"
                : i === chosen
                  ? "border-brand/40 bg-brand-soft"
                  : "border-line opacity-60";
            return (
              <button
                key={option}
                type="button"
                disabled={answered}
                onClick={() => setChosen(i)}
                className={`flex items-start gap-3 rounded-2xl border-2 px-4 py-3 text-left transition ${style}`}
              >
                <span className="grid size-6 shrink-0 place-items-center rounded-full bg-muted text-xs font-bold">{"ABCD"[i]}</span>
                <span>{option}</span>
                {answered && isCorrect && <span className="ml-auto text-success">✓</span>}
              </button>
            );
          })}
        </div>
        {answered && (
          <div className="mt-5 rounded-2xl bg-muted px-4 py-3" aria-live="polite">
            <p className="font-semibold">{right ? "Correct!" : "Not quite."}</p>
            <p className="mt-1 text-subtle">{question.explanation}</p>
          </div>
        )}
      </div>
      {answered && (
        <Button className="mt-5 w-full py-3.5 text-base" onClick={() => onAnswered(right)}>
          Continue
        </Button>
      )}
    </div>
  );
}
