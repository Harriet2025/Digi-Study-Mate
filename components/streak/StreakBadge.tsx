"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { useCurrentUser } from "@/components/auth/useCurrentUser";
import { api, type Streak } from "@/lib/api";
import StreakFlame from "./StreakFlame";

/** Fired after the daily drill (or anything else that changes the streak) so the header flame updates. */
export const STREAK_CHANGED = "studymate:streak";

export function announceStreak(streak: Streak) {
  window.dispatchEvent(new CustomEvent<Streak>(STREAK_CHANGED, { detail: streak }));
}

/** The flame and streak count in the header; opens today's drill. */
export default function StreakBadge() {
  const user = useCurrentUser();
  const pathname = usePathname();
  const [streak, setStreak] = useState<Streak | null>(null);
  const member = Boolean(user && !user.isGuest);

  useEffect(() => {
    if (!member) return;
    let cancelled = false;
    const load = () =>
      api
        .streak()
        .then((s) => !cancelled && setStreak(s))
        .catch(() => {});
    load();
    const onChange = (e: Event) => setStreak((e as CustomEvent<Streak>).detail);
    window.addEventListener(STREAK_CHANGED, onChange);
    window.addEventListener("focus", load);
    return () => {
      cancelled = true;
      window.removeEventListener(STREAK_CHANGED, onChange);
      window.removeEventListener("focus", load);
    };
  }, [member, pathname]);

  if (!member || !streak) return null;
  const label = streak.activeToday
    ? `${streak.current}-day streak. You've studied today.`
    : streak.current > 0
      ? `${streak.current}-day streak. Do today's drill to keep it.`
      : "No streak yet. Start today's drill.";

  return (
    <Link
      href="/drill"
      title={label}
      aria-label={label}
      className={`inline-flex items-center gap-1 rounded-full py-1.5 pr-3 pl-2 text-sm font-bold transition focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none ${
        streak.activeToday ? "bg-flame-soft text-flame-deep hover:bg-flame-soft/70" : "text-subtle hover:bg-muted"
      }`}
    >
      <StreakFlame lit={streak.activeToday} className="size-6" />
      <span aria-hidden="true">{streak.current}</span>
    </Link>
  );
}
