"use client";

import { useId } from "react";

/**
 * The study-streak flame: layered fire that flickers when today's studying is done, grey and still when it isn't yet.
 * Decorative: say the streak in text next to it.
 */
export default function StreakFlame({ lit, className = "size-8", burst = false }: { lit: boolean; className?: string; burst?: boolean }) {
  const id = useId().replace(/:/g, "");
  const colors = lit
    ? { outer: ["#dc2626", "#f97316"], middle: ["#f97316", "#fbbf24"], inner: ["#fde68a", "#fffbeb"], glow: "#fb923c" }
    : { outer: ["#9ca3af", "#d1d5db"], middle: ["#d1d5db", "#e5e7eb"], inner: ["#f3f4f6", "#ffffff"], glow: "#e5e7eb" };

  return (
    <svg viewBox="0 0 64 80" className={`${className} ${lit ? "flame-lit" : ""} ${burst ? "flame-burst" : ""}`} aria-hidden="true">
      <defs>
        {(["outer", "middle", "inner"] as const).map((layer) => (
          <linearGradient key={layer} id={`${id}-${layer}`} x1="0" y1="1" x2="0" y2="0">
            <stop offset="0%" stopColor={colors[layer][0]} />
            <stop offset="100%" stopColor={colors[layer][1]} />
          </linearGradient>
        ))}
        <radialGradient id={`${id}-glow`}>
          <stop offset="0%" stopColor={colors.glow} stopOpacity="0.9" />
          <stop offset="100%" stopColor={colors.glow} stopOpacity="0" />
        </radialGradient>
      </defs>

      {lit && <ellipse className="flame-glow" cx="32" cy="62" rx="30" ry="18" fill={`url(#${id}-glow)`} />}
      <path
        className="flame-layer flame-outer"
        fill={`url(#${id}-outer)`}
        d="M32 3C36 17 52 26 52 48C52 64 43 76 32 76C21 76 12 64 12 48C12 38 17 30 22 23C22 31 25 36 28 36C26 24 28 12 32 3Z"
      />
      <path
        className="flame-layer flame-middle"
        fill={`url(#${id}-middle)`}
        d="M32 25C35 35 45 42 45 54C45 66 39 73 32 73C25 73 19 66 19 56C19 48 24 43 27 39C28 45 30 48 31.5 48C30 40 30 32 32 25Z"
      />
      <path
        className="flame-layer flame-inner"
        fill={`url(#${id}-inner)`}
        d="M32 45C34 51 39 56 39 62C39 68 36 72.5 32 72.5C28 72.5 25 68 25 63C25 57 30 53 32 45Z"
      />
      {lit && (
        <g fill="#fbbf24">
          <circle className="flame-spark" cx="22" cy="30" r="1.4" style={{ animationDelay: "0.2s" }} />
          <circle className="flame-spark" cx="43" cy="24" r="1.1" style={{ animationDelay: "0.9s" }} />
          <circle className="flame-spark" cx="36" cy="14" r="1" style={{ animationDelay: "1.4s" }} />
        </g>
      )}
    </svg>
  );
}
