"use client";

import { Check, Minus, Smartphone } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api, ApiError, formatDay, formatMoney, type BillingStatus, type PassId } from "@/lib/api";
import { ErrorNote, LoadingBlock, PageHeader, Pill, ProgressBar } from "@/components/ui";
import { COMING_SOON, COMPARISON, type Cell } from "./compare";

const DAY_MS = 86_400_000;

/** Premium passes paid with mobile money or card (Paystack), what's left of the free allowance, and Free vs Premium. */
export default function PremiumView() {
  const [billing, setBilling] = useState<BillingStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [paying, setPaying] = useState<PassId | null>(null);
  const [notOpen, setNotOpen] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      setBilling(await api.billing());
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't load Premium.");
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const pay = async (plan: PassId) => {
    // Until the Paystack key is on the server there is nowhere to send them: say so instead of a dead button.
    if (!billing?.paymentsReady) return setNotOpen(true);
    setPaying(plan);
    setError(null);
    try {
      const { authorizationUrl } = await api.checkout(plan);
      window.location.assign(authorizationUrl); // Paystack's page: choose mobile money or card
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't start the payment. Please try again.");
      setPaying(null);
    }
  };

  if (error && !billing) return <ErrorNote onRetry={load}>{error}</ErrorNote>;
  if (!billing) return <LoadingBlock label="Loading Premium…" />;

  const premium = billing.plan === "premium" && billing.premiumUntil;
  const daysLeft = premium ? Math.max(0, Math.ceil((new Date(billing.premiumUntil!).getTime() - Date.now()) / DAY_MS)) : 0;
  const free = billing.limits.free;

  return (
    <div className="space-y-12">
      <PageHeader
        eyebrow="Premium"
        title={billing.onTrial ? `Premium is free for your first ${billing.trialDays} days` : premium ? "You're Premium" : "Study without limits"}
        description={
          billing.onTrial
            ? `Everything is unlocked until ${formatDay(billing.premiumUntil!)} (${daysLeft} day${daysLeft === 1 ? "" : "s"} left), and there's nothing to pay. After that, buy a pass to keep Premium or carry on with the free plan.`
            : premium
            ? `Your pass runs until ${formatDay(billing.premiumUntil!)}${daysLeft <= 2 ? `, which is ${daysLeft <= 1 ? "very soon" : "in 2 days"}. Add another pass to keep going.` : "."}`
            : "Pay for a week, a month or the whole exam season, with mobile money or a card. A pass never renews by itself."
        }
      />

      {error && <ErrorNote>{error}</ErrorNote>}

      {/* Passes */}
      <section aria-labelledby="passes">
        <h2 id="passes" className="sr-only">
          Premium passes
        </h2>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {billing.passes.map((p) => {
            const best = p.id === "exam";
            return (
              <div
                key={p.id}
                className={`flex flex-col rounded-2xl border p-6 ${best ? "border-brand bg-brand text-white shadow-xl shadow-brand/20" : "border-line bg-canvas"}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <p className={`text-sm font-semibold ${best ? "text-brand-soft" : "text-brand"}`}>{p.name}</p>
                  {best && <Pill tone="glass">Best for exams</Pill>}
                </div>
                <p className="mt-2 font-display text-4xl font-bold">{formatMoney(p.amount, billing.currency)}</p>
                <p className={`text-sm ${best ? "text-white/75" : "text-subtle"}`}>
                  {p.days} days · about {formatMoney(Math.round(p.amount / p.days), billing.currency)} a day
                </p>
                <p className={`mt-4 flex-1 text-sm ${best ? "text-white/85" : ""}`}>{p.note}</p>
                <button
                  type="button"
                  disabled={paying !== null}
                  onClick={() => pay(p.id)}
                  className={`mt-6 inline-flex items-center justify-center gap-2 rounded-full px-5 py-3 font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${
                    best ? "bg-white text-brand hover:bg-brand-soft" : "bg-brand text-white hover:bg-brand-deep"
                  }`}
                >
                  <Smartphone className="size-4" aria-hidden="true" />
                  {paying === p.id ? "Opening payment…" : premium ? "Add this pass" : "Pay with mobile money"}
                </button>
              </div>
            );
          })}
        </div>
        {notOpen && (
          <p role="status" className="mt-4 rounded-2xl border border-brand/20 bg-brand-soft/60 px-4 py-3 text-brand-deep">
            We can&apos;t take payments just yet, so nothing was charged.{" "}
            {premium ? `You have Premium until ${formatDay(billing.premiumUntil!)} anyway.` : "The free plan keeps working in the meantime."}
          </p>
        )}
        <p className="mt-4 text-sm text-subtle">
          {billing.paymentsReady
            ? "You'll pay on Paystack's secure page with MTN MoMo, Telecel Cash, AirtelTigo Money or a card, and approve it on your phone. Adding a pass while you're Premium, or during your free days, adds its days to the end."
            : "Payments are opening soon. Everything on the free plan works in the meantime."}
        </p>
      </section>

      {/* Free allowance */}
      {!premium && (
        <section aria-labelledby="usage" className="rounded-2xl border border-line bg-canvas p-6">
          <h2 id="usage" className="font-display text-xl font-semibold">
            Your free plan this month
          </h2>
          <div className="mt-5 grid grid-cols-1 gap-5 sm:grid-cols-3">
            <Usage label="Lessons" used={billing.usage.lessons} allowed={free.lessons_per_month} />
            <Usage label="Teach-backs" used={billing.usage.teachBacks} allowed={free.teach_backs_per_month} />
            <Usage label="Marked mock exams" used={billing.usage.mockExams} allowed={free.mock_exams_per_month} />
          </div>
          <p className="mt-4 text-sm text-subtle">Your allowance starts again on the 1st of each month.</p>
        </section>
      )}

      {/* Free vs Premium */}
      <section aria-labelledby="compare">
        <h2 id="compare" className="font-display text-2xl font-semibold">
          Free and Premium
        </h2>
        <div className="mt-5 overflow-x-auto rounded-2xl border border-line bg-canvas">
          <table className="w-full min-w-[34rem] text-left text-sm">
            <thead className="border-b border-line bg-muted/60">
              <tr>
                <th scope="col" className="px-4 py-3 font-semibold">
                  <span className="sr-only">Feature</span>
                </th>
                <th scope="col" className="px-4 py-3 font-semibold">
                  Free
                </th>
                <th scope="col" className="px-4 py-3 font-semibold text-brand">
                  Premium
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {COMPARISON.map((row) => (
                <tr key={row.feature}>
                  <th scope="row" className="px-4 py-3 font-medium">
                    {row.feature}
                  </th>
                  <td className="px-4 py-3 text-subtle">
                    <CellValue value={row.free} />
                  </td>
                  <td className="px-4 py-3 font-medium">
                    <CellValue value={row.premium} />
                  </td>
                </tr>
              ))}
              {COMING_SOON.map((feature) => (
                <tr key={feature}>
                  <th scope="row" className="px-4 py-3 font-medium">
                    {feature}
                  </th>
                  <td className="px-4 py-3 text-subtle">
                    <CellValue value={false} />
                  </td>
                  <td className="px-4 py-3">
                    <Pill tone="brand">Coming soon</Pill>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function Usage({ label, used, allowed }: { label: string; used: number; allowed: number | null }) {
  if (allowed === null) return null;
  return (
    <div>
      <div className="flex items-baseline justify-between text-sm">
        <span className="font-medium">{label}</span>
        <span className="text-subtle tabular-nums">
          {Math.min(used, allowed)} of {allowed}
        </span>
      </div>
      <ProgressBar value={(used / allowed) * 100} className="mt-2" />
    </div>
  );
}

function CellValue({ value }: { value: Cell }) {
  if (value === true) return <Check className="size-5 text-success" aria-label="Included" />;
  if (value === false) return <Minus className="size-5 text-subtle" aria-label="Not included" />;
  return <>{value}</>;
}
