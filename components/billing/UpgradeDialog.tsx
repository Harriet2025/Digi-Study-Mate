"use client";

import { Sparkles } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { api, formatMoney, UPGRADE_EVENT } from "@/lib/api";

const PERKS = [
  "Unlimited lessons, with natural, human-like voices",
  "Upload 50+ photos and long notes",
  "Watch mode: your lesson as an animated video",
  "Offline downloads and the talk-to-tutor voice",
  "Host quiz battles and listen together with your class",
  "Unlimited marked mock exams",
];

/** Opens whenever the server says a free allowance is used up or a feature is Premium (HTTP 402). */
export default function UpgradeDialog() {
  const ref = useRef<HTMLDialogElement>(null);
  const [message, setMessage] = useState("");
  const [from, setFrom] = useState<string | null>(null);
  const pathname = usePathname();

  useEffect(() => {
    const open = (e: Event) => {
      setMessage((e as CustomEvent<{ message: string }>).detail.message);
      if (!ref.current?.open) ref.current?.showModal();
      api
        .billing()
        .then((b) => {
          const cheapest = [...b.passes].sort((a, z) => a.amount - z.amount)[0];
          if (cheapest) setFrom(`From ${formatMoney(cheapest.amount, b.currency)} a week`);
        })
        .catch(() => {});
    };
    window.addEventListener(UPGRADE_EVENT, open);
    return () => window.removeEventListener(UPGRADE_EVENT, open);
  }, []);

  useEffect(() => ref.current?.close(), [pathname]);

  return (
    <dialog
      ref={ref}
      aria-labelledby="upgrade-title"
      className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-3xl border border-line bg-canvas p-0 text-ink shadow-2xl backdrop:bg-ink/50"
      onClick={(e) => e.target === ref.current && ref.current?.close()}
    >
      <div className="p-6 sm:p-7">
        <span className="grid size-12 place-items-center rounded-2xl bg-brand-soft text-brand-deep" aria-hidden="true">
          <Sparkles className="size-6" />
        </span>
        <h2 id="upgrade-title" className="mt-4 font-display text-2xl font-bold">
          Go Premium
        </h2>
        {message && <p className="mt-2 text-subtle">{message}</p>}
        <ul className="mt-5 space-y-2 text-sm">
          {PERKS.map((p) => (
            <li key={p} className="flex gap-2">
              <span className="text-success" aria-hidden="true">
                ✓
              </span>
              {p}
            </li>
          ))}
        </ul>
        <p className="mt-5 text-sm font-semibold">{from ?? "Weekly, monthly and exam-season passes"} · pay with mobile money or card</p>
        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={() => ref.current?.close()}
            className="rounded-full px-5 py-2.5 text-sm font-medium text-ink hover:bg-muted"
          >
            Not now
          </button>
          <Link
            href="/premium"
            onClick={() => ref.current?.close()}
            className="inline-flex items-center justify-center rounded-full bg-brand px-5 py-2.5 text-sm font-medium text-white shadow-sm hover:bg-brand-deep"
          >
            See Premium passes
          </Link>
        </div>
      </div>
    </dialog>
  );
}
