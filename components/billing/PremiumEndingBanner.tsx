"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useCurrentUser } from "@/components/auth/useCurrentUser";
import { formatDay } from "@/lib/api";

const SOON_MS = 2 * 86_400_000;

/** A reminder under the header when Premium (a pass or the free trial) ends within two days (passes never renew by themselves). */
export default function PremiumEndingBanner() {
  const user = useCurrentUser();
  const [dismissed, setDismissed] = useState(true);
  const until = user?.isPremium ? user.premiumUntil : null;
  const key = until ? `studymate.premiumReminder.${until.slice(0, 10)}` : "";

  useEffect(() => {
    if (!key) return;
    try {
      setDismissed(localStorage.getItem(key) === new Date().toDateString());
    } catch {
      setDismissed(false);
    }
  }, [key]);

  if (!until || dismissed || new Date(until).getTime() - Date.now() > SOON_MS) return null;

  return (
    <div className="border-b border-line bg-brand-soft/70 text-sm text-brand-deep">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-2.5 sm:px-6">
        <p>
          Your {user?.onTrial ? "free Premium" : "Premium pass"} ends on <strong>{formatDay(until)}</strong>. Add a pass to keep everything unlocked.
        </p>
        <div className="flex items-center gap-1">
          <Link href="/premium" className="rounded-full bg-brand px-3.5 py-1.5 font-medium text-white hover:bg-brand-deep">
            See passes
          </Link>
          <button
            type="button"
            onClick={() => {
              setDismissed(true);
              try {
                localStorage.setItem(key, new Date().toDateString());
              } catch {
                /* storage unavailable */
              }
            }}
            className="rounded-full px-3 py-1.5 font-medium hover:bg-brand-soft"
          >
            Later
          </button>
        </div>
      </div>
    </div>
  );
}
