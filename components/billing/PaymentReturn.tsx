"use client";

import { Sparkles } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, formatDay } from "@/lib/api";
import { ErrorNote, LinkButton, Spinner } from "@/components/ui";

/** Mobile money can take a little while to confirm after the student approves it on their phone. */
const CHECKS = 6;
const CHECK_EVERY_MS = 4000;

/** After Paystack: confirms the payment and turns Premium on. */
export default function PaymentReturn({ reference }: { reference: string }) {
  const [state, setState] = useState<"checking" | "paid" | "pending" | "failed">("checking");
  const [until, setUntil] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const checks = useRef(0);

  const check = useCallback(async () => {
    if (!reference) return setState("failed");
    setError(null);
    try {
      const { payment, billing } = await api.verifyPayment(reference);
      if (payment.status === "success") {
        setUntil(billing.premiumUntil);
        return setState("paid");
      }
      if (payment.status === "failed") return setState("failed");
      checks.current += 1;
      if (checks.current < CHECKS) {
        window.setTimeout(check, CHECK_EVERY_MS);
        setState("checking");
      } else setState("pending");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't check your payment.");
      setState("pending");
    }
  }, [reference]);

  useEffect(() => {
    check();
  }, [check]);

  if (state === "checking") {
    return (
      <div className="py-20 text-center" role="status" aria-live="polite">
        <Spinner className="mx-auto size-8 text-brand" />
        <p className="mt-4 font-display text-2xl font-semibold">Confirming your payment…</p>
        <p className="mt-2 text-subtle">If you&apos;re paying with mobile money, approve the prompt on your phone.</p>
      </div>
    );
  }

  if (state === "paid") {
    return (
      <div className="rounded-3xl bg-ink px-6 py-12 text-center text-canvas sm:px-10" aria-live="polite">
        <span className="mx-auto grid size-16 place-items-center rounded-2xl bg-canvas/10 text-brand-soft" aria-hidden="true">
          <Sparkles className="size-8" />
        </span>
        <h1 className="mt-5 font-display text-4xl font-bold">You&apos;re Premium!</h1>
        <p className="mx-auto mt-3 max-w-sm text-canvas/80">
          Thank you. Everything is unlocked{until ? ` until ${formatDay(until)}` : ""}. We&apos;ll remind you before it ends.
        </p>
        {/* A full page load, so the header picks up Premium straight away. */}
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <a href="/upload" className="inline-flex items-center justify-center rounded-full bg-brand px-5 py-2.5 text-sm font-medium text-white hover:bg-brand-deep">
            Study new notes
          </a>
          <a href="/library" className="inline-flex items-center justify-center rounded-full border border-canvas/30 px-5 py-2.5 text-sm font-medium hover:bg-canvas/10">
            Go to my library
          </a>
        </div>
      </div>
    );
  }

  return (
    <div className="py-12 text-center">
      <h1 className="font-display text-3xl font-bold">{state === "failed" ? "The payment didn't go through" : "We're still waiting for your payment"}</h1>
      <p className="mx-auto mt-3 max-w-md text-subtle">
        {state === "failed"
          ? "Nothing was charged. You can try again, with mobile money or a card."
          : "If you approved it on your phone, it can take a minute. Check again in a moment. You won't be charged twice."}
      </p>
      {error && (
        <div className="mx-auto mt-6 max-w-md text-left">
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}
      <div className="mt-8 flex flex-wrap justify-center gap-3">
        {state === "pending" && (
          <button
            type="button"
            onClick={() => {
              checks.current = 0;
              setState("checking");
              void check();
            }}
            className="inline-flex items-center justify-center rounded-full bg-brand px-5 py-2.5 text-sm font-medium text-white hover:bg-brand-deep"
          >
            Check again
          </button>
        )}
        <LinkButton href="/premium" variant="secondary">
          Back to Premium
        </LinkButton>
      </div>
    </div>
  );
}
