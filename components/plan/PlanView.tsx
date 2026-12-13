"use client";

import { CalendarDays, Check, Pencil, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api, ApiError, type PlanTask, type StudyPlan } from "@/lib/api";
import { Button, EmptyState, ErrorNote, LoadingBlock, PageHeader } from "@/components/ui";

type Exam = StudyPlan["exams"][number];
type Lesson = { guideId: string; title: string; notes: string };

function dayName(iso: string, today: string): string {
  if (iso === today) return "Today";
  const d = new Date(`${iso}T12:00:00`);
  const tomorrow = new Date(`${today}T12:00:00`);
  tomorrow.setDate(tomorrow.getDate() + 1);
  if (d.toDateString() === tomorrow.toDateString()) return "Tomorrow";
  return d.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "short" });
}

/** Exam countdown: the student's exams, and what to study each day until them. */
export default function PlanView() {
  const [plan, setPlan] = useState<StudyPlan | null>(null);
  const [lessons, setLessons] = useState<Lesson[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Exam | "new" | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setPlan(await api.plan());
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't load your plan.");
    }
  }, []);

  useEffect(() => {
    load();
    api
      .library()
      .then((lib) =>
        setLessons(
          lib.documents.flatMap((d) => d.guides.filter((g) => g.status === "ready").map((g) => ({ guideId: g.guideId, title: g.title, notes: d.filename }))),
        ),
      )
      .catch(() => {});
  }, [load]);

  const tick = async (task: PlanTask) => {
    const done = !task.done;
    setPlan((p) => p && { ...p, days: p.days.map((d) => ({ ...d, tasks: d.tasks.map((t) => (t.key === task.key ? { ...t, done } : t)) })) });
    try {
      await api.tickTask(task.key, done);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't save that.");
      load();
    }
  };

  if (error && !plan) return <ErrorNote onRetry={load}>{error}</ErrorNote>;
  if (!plan) return <LoadingBlock label="Loading your plan…" />;

  const upcoming = plan.exams.filter((e) => e.daysLeft >= 0);
  const past = plan.exams.filter((e) => e.daysLeft < 0);
  const [today, ...week] = plan.days;

  return (
    <div className="space-y-10">
      <PageHeader
        eyebrow="Exam countdown"
        title="Your study plan"
        description="Add your exams and the lessons for each. Study Mate works out what to do every day, and changes it as the exams get closer."
        actions={
          editing === null && (
            <Button onClick={() => setEditing("new")}>
              <Plus className="size-4" aria-hidden="true" /> Add an exam
            </Button>
          )
        }
      />
      {error && <ErrorNote>{error}</ErrorNote>}

      {editing !== null && (
        <ExamForm
          exam={editing === "new" ? null : editing}
          lessons={lessons}
          today={plan.today}
          onCancel={() => setEditing(null)}
          onSaved={(p) => {
            setPlan(p);
            setEditing(null);
          }}
        />
      )}

      {upcoming.length === 0 && editing === null ? (
        <EmptyState
          icon={<CalendarDays className="size-7" />}
          title="No exams yet"
          action={<Button onClick={() => setEditing("new")}>Add your first exam</Button>}
        >
          Tell Study Mate when your exams are, and you&apos;ll get a plan for every day until then: what to revise, when to quiz yourself and when to sit a mock.
        </EmptyState>
      ) : (
        <>
          {/* Countdowns */}
          <section aria-label="Your exams" className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {upcoming.map((exam) => (
              <Countdown key={exam.id} exam={exam} onEdit={() => setEditing(exam)} onRemoved={load} />
            ))}
          </section>

          {/* Today */}
          {today && (
            <section aria-labelledby="today" className="rounded-2xl border border-line bg-canvas p-5 sm:p-6">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 id="today" className="font-display text-2xl font-semibold">
                  Today
                </h2>
                {today.tasks.length > 0 && (
                  <p className="text-sm text-subtle">
                    {today.tasks.filter((t) => t.done).length} of {today.tasks.length} done · about{" "}
                    {today.tasks.reduce((n, t) => n + t.minutes, 0)} minutes
                  </p>
                )}
              </div>
              {today.tasks.length === 0 ? (
                <p className="mt-3 text-subtle">Nothing planned today. Enjoy the break, or do the daily drill.</p>
              ) : (
                <ul className="mt-4 divide-y divide-line">
                  {today.tasks.map((task) => (
                    <TaskRow key={task.key} task={task} onTick={() => tick(task)} />
                  ))}
                </ul>
              )}
            </section>
          )}

          {/* The rest of the week */}
          <section aria-labelledby="week">
            <h2 id="week" className="font-display text-xl font-semibold">
              The next few days
            </h2>
            <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
              {week.map((day) => (
                <div key={day.date} className="rounded-2xl border border-line bg-canvas p-4">
                  <p className="font-semibold">{dayName(day.date, plan.today)}</p>
                  {day.tasks.length === 0 ? (
                    <p className="mt-1 text-sm text-subtle">Free day</p>
                  ) : (
                    <ul className="mt-2 space-y-1.5 text-sm">
                      {day.tasks.map((t) => (
                        <li key={t.key} className="flex gap-2">
                          <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-brand" aria-hidden="true" />
                          <span>
                            {t.title} <span className="text-subtle">· {t.minutes} min</span>
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
            </div>
          </section>
        </>
      )}

      {past.length > 0 && (
        <section aria-labelledby="past">
          <h2 id="past" className="font-display text-lg font-semibold text-subtle">
            Finished exams
          </h2>
          <ul className="mt-2 flex flex-wrap gap-2">
            {past.map((e) => (
              <li key={e.id}>
                <RemoveButton examId={e.id} label={e.course} onRemoved={load} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function Countdown({ exam, onEdit, onRemoved }: { exam: Exam; onEdit: () => void; onRemoved: () => void }) {
  const close = exam.daysLeft <= 3;
  return (
    <div className={`rounded-2xl p-5 ${close ? "bg-ink text-canvas" : "border border-line bg-canvas"}`}>
      <p className={`text-xs font-semibold tracking-[0.16em] uppercase ${close ? "text-brand-soft" : "text-brand-deep"}`}>{exam.course}</p>
      <p className="mt-2 font-display text-5xl font-bold tabular-nums">
        {exam.daysLeft}
        <span className={`ml-2 font-sans text-base font-medium ${close ? "text-canvas/70" : "text-subtle"}`}>
          {exam.daysLeft === 0 ? "· it's today" : exam.daysLeft === 1 ? "day to go" : "days to go"}
        </span>
      </p>
      <p className={`mt-1 text-sm ${close ? "text-canvas/75" : "text-subtle"}`}>
        {new Date(`${exam.examDate}T12:00:00`).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })} ·{" "}
        {exam.guides.length} lesson{exam.guides.length === 1 ? "" : "s"}
      </p>
      <div className="mt-4 flex items-center gap-1">
        <button
          type="button"
          onClick={onEdit}
          className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium ${close ? "hover:bg-canvas/10" : "hover:bg-muted"}`}
        >
          <Pencil className="size-3.5" aria-hidden="true" /> Edit
        </button>
        <RemoveButton examId={exam.id} onRemoved={onRemoved} dark={close} />
      </div>
    </div>
  );
}

/** Two taps to remove, instead of a pop-up. */
function RemoveButton({ examId, label, onRemoved, dark = false }: { examId: string; label?: string; onRemoved: () => void; dark?: boolean }) {
  const [sure, setSure] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        if (!sure) return setSure(true);
        await api.removeExam(examId).catch(() => {});
        onRemoved();
      }}
      onBlur={() => setSure(false)}
      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium ${
        sure ? "bg-brand text-white" : dark ? "hover:bg-canvas/10" : "border border-line hover:bg-muted"
      }`}
    >
      <Trash2 className="size-3.5" aria-hidden="true" />
      {sure ? "Tap again to remove" : label ? `Remove ${label}` : "Remove"}
    </button>
  );
}

function TaskRow({ task, onTick }: { task: PlanTask; onTick: () => void }) {
  return (
    <li className="flex items-start gap-3 py-3">
      <button
        type="button"
        role="checkbox"
        aria-checked={task.done}
        aria-label={`Done: ${task.title}`}
        onClick={onTick}
        className={`mt-0.5 grid size-6 shrink-0 place-items-center rounded-full border-2 transition ${
          task.done ? "border-success bg-success text-white" : "border-line hover:border-brand"
        }`}
      >
        {task.done && <Check className="size-3.5" aria-hidden="true" />}
      </button>
      <div className="min-w-0 flex-1">
        <p className={`font-medium ${task.done ? "text-subtle line-through" : ""}`}>{task.title}</p>
        <p className="text-sm text-subtle">
          {task.detail} · {task.minutes} min · {task.course}
        </p>
      </div>
      {!task.done && (
        <Link href={task.href} className="shrink-0 rounded-full bg-brand px-3.5 py-1.5 text-sm font-medium text-white hover:bg-brand-deep">
          Start
        </Link>
      )}
    </li>
  );
}

function ExamForm({
  exam,
  lessons,
  today,
  onCancel,
  onSaved,
}: {
  exam: Exam | null;
  lessons: Lesson[];
  today: string;
  onCancel: () => void;
  onSaved: (plan: StudyPlan) => void;
}) {
  const [course, setCourse] = useState(exam?.course ?? "");
  const [examDate, setExamDate] = useState(exam?.examDate ?? "");
  const [chosen, setChosen] = useState<string[]>(exam?.guides.map((g) => g.guideId) ?? []);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const body = { course, examDate, guideIds: chosen };
      onSaved(exam ? await api.editExam(exam.id, body) : await api.addExam(body));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't save the exam.");
      setSaving(false);
    }
  };

  return (
    <form
      className="rounded-2xl border border-line bg-canvas p-5 sm:p-6"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <h2 className="font-display text-xl font-semibold">{exam ? `Edit ${exam.course}` : "Add an exam"}</h2>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <label className="block">
          <span className="text-sm font-medium">Course or exam</span>
          <input
            value={course}
            onChange={(e) => setCourse(e.target.value)}
            required
            maxLength={200}
            placeholder="e.g. Database Systems"
            className="mt-1 w-full rounded-xl border border-line bg-canvas px-3 py-2.5 focus:border-brand focus:outline-none"
          />
        </label>
        <label className="block">
          <span className="text-sm font-medium">Exam date</span>
          <input
            type="date"
            value={examDate}
            min={today}
            onChange={(e) => setExamDate(e.target.value)}
            required
            className="mt-1 w-full rounded-xl border border-line bg-canvas px-3 py-2.5 focus:border-brand focus:outline-none"
          />
        </label>
      </div>
      <fieldset className="mt-5">
        <legend className="text-sm font-medium">Lessons for this exam, in the order to revise them</legend>
        {lessons.length === 0 ? (
          <p className="mt-2 text-sm text-subtle">
            You have no lessons yet. <Link href="/upload" className="font-medium text-brand-deep underline">Study your notes</Link> first, then add them here.
          </p>
        ) : (
          <ul className="mt-2 grid max-h-64 gap-1 overflow-y-auto sm:grid-cols-2">
            {lessons.map((l) => {
              const on = chosen.includes(l.guideId);
              return (
                <li key={l.guideId}>
                  <label className={`flex cursor-pointer items-start gap-2.5 rounded-xl px-3 py-2 ${on ? "bg-brand-soft/60" : "hover:bg-muted"}`}>
                    <input
                      type="checkbox"
                      checked={on}
                      onChange={() => setChosen((c) => (on ? c.filter((x) => x !== l.guideId) : [...c, l.guideId]))}
                      className="mt-1 accent-brand"
                    />
                    <span className="min-w-0">
                      <span className="block font-medium">{l.title}</span>
                      <span className="block truncate text-xs text-subtle">{l.notes}</span>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        )}
      </fieldset>
      {error && (
        <div className="mt-4">
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}
      <div className="mt-5 flex flex-wrap gap-2">
        <Button type="submit" disabled={saving || !course.trim() || !examDate}>
          {saving ? "Saving…" : exam ? "Save changes" : "Add to my plan"}
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
