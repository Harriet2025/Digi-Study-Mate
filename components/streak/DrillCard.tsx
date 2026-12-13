"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api, type Streak } from "@/lib/api";
import StreakFlame from "./StreakFlame";

/** On the library: today's drill and the streak, one tap away. */
export default function DrillCard() {
  const [streak, setStreak] = useState<Streak | null>(null);

  useEffect(() => {
    api.streak().then(setStreak).catch(() => {});
  }, []);

  if (!streak) return null;
  const done = streak.drillDoneToday;
  return (
    <Link
      href="/drill"
      className="group flex items-center gap-4 rounded-2xl border border-line bg-canvas p-5 transition hover:-translate-y-0.5 hover:border-brand/30 hover:shadow-lg hover:shadow-ink/5"
    >
      <StreakFlame lit={streak.activeToday} className="size-14 shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="text-xs font-semibold tracking-[0.16em] text-brand-deep uppercase">
          {streak.current > 0 ? `${streak.current}-day streak` : "Daily drill"}
        </p>
        <p className="mt-1 font-display text-lg leading-snug font-semibold">
          {done ? "Today's drill is done. See you tomorrow!" : "Today's 10-minute drill is ready"}
        </p>
        <p className="text-sm text-subtle">
          {done
            ? "You can practise again any time."
            : streak.current > 0
              ? "Do it today to keep your flame burning."
              : "Flashcards and quick questions from your lessons. Finish it to start a streak."}
        </p>
      </div>
      <span className="hidden shrink-0 rounded-full bg-brand px-4 py-2 text-sm font-medium text-white transition group-hover:bg-brand-deep sm:inline">
        {done ? "Practise again" : "Start"}
      </span>
    </Link>
  );
}
