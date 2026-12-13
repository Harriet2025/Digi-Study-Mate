"use client";

import type { ReactNode } from "react";
import type { WatchScene } from "@/lib/api";

type Item = WatchScene["items"][number];

/** One Watch mode scene. Item i is shown once `visible > i` (the narrator has started talking about it). */
export function WatchStage({ scene, visible, time, documentId }: { scene: WatchScene; visible: number; time: number; documentId: string }) {
  return (
    <div className="relative flex aspect-[4/5] w-full flex-col overflow-hidden p-5 pb-20 sm:aspect-video sm:p-10 sm:pb-20">
      <div aria-hidden="true" className="pointer-events-none absolute -top-24 -right-20 size-72 rounded-full bg-brand/60 blur-3xl" />
      <div aria-hidden="true" className="pointer-events-none absolute -bottom-28 -left-16 size-64 rounded-full bg-brand-deep/70 blur-3xl" />
      <div className="relative flex min-h-0 flex-1 flex-col">
        {scene.template === "title" ? (
          <Title scene={scene} />
        ) : (
          <>
            <h3 className="watch-in font-display text-xl leading-tight font-semibold text-balance sm:text-3xl">{scene.heading}</h3>
            <div className="mt-4 min-h-0 flex-1 sm:mt-6">
              <Body scene={scene} visible={visible} time={time} documentId={documentId} />
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function Body({ scene, visible, time, documentId }: { scene: WatchScene; visible: number; time: number; documentId: string }) {
  const items = scene.items;
  switch (scene.template) {
    case "process":
      return <Process items={items} visible={visible} />;
    case "cycle":
      return <Cycle items={items} visible={visible} />;
    case "compare":
      return <Compare items={items} visible={visible} />;
    case "timeline":
      return <Timeline items={items} visible={visible} />;
    case "definition":
      return <Definition items={items} visible={visible} />;
    case "equation":
      return <Equation items={items} visible={visible} />;
    case "analogy":
      return <Analogy items={items} visible={visible} />;
    case "slide":
      return <Slide scene={scene} visible={visible} time={time} documentId={documentId} />;
    default:
      return <Points items={items} visible={visible} />;
  }
}

/** Fades and rises into place when shown. */
function Reveal({ shown, className = "", children }: { shown: boolean; className?: string; children: ReactNode }) {
  return (
    <div
      className={`transition-all duration-500 ease-out motion-reduce:transition-none ${shown ? "translate-y-0 opacity-100" : "translate-y-3 opacity-0"} ${className}`}
    >
      {children}
    </div>
  );
}

function ItemText({ item, big = false }: { item: Item; big?: boolean }) {
  return (
    <>
      <p className={`font-semibold leading-snug ${big ? "text-base sm:text-xl" : "text-sm sm:text-lg"}`}>{item.label}</p>
      {item.detail && <p className="mt-1 text-xs leading-snug text-canvas/75 sm:text-sm">{item.detail}</p>}
    </>
  );
}

function Title({ scene }: { scene: WatchScene }) {
  return (
    <div className="m-auto max-w-2xl text-center">
      <p className="watch-in text-xs font-semibold tracking-[0.2em] text-brand-soft uppercase">Study Mate · Watch</p>
      <h3 className="watch-in mt-3 font-display text-3xl leading-tight font-bold text-balance sm:text-5xl">{scene.heading}</h3>
      <p className="watch-in mt-4 text-sm text-canvas/80 sm:text-lg [animation-delay:300ms]">{scene.intro}</p>
    </div>
  );
}

function Points({ items, visible }: { items: Item[]; visible: number }) {
  return (
    <div className="grid gap-2 sm:grid-cols-2 sm:gap-3">
      {items.map((item, i) => (
        <Reveal key={i} shown={i < visible} className="flex gap-3 rounded-2xl bg-canvas/10 p-3 sm:p-4">
          <span className="grid size-7 shrink-0 place-items-center rounded-full bg-brand-soft text-sm font-bold text-brand-deep">{i + 1}</span>
          <div className="min-w-0">
            <ItemText item={item} />
          </div>
        </Reveal>
      ))}
    </div>
  );
}

function Process({ items, visible }: { items: Item[]; visible: number }) {
  return (
    <div className="flex h-full flex-col gap-1 sm:flex-row sm:items-center sm:gap-2">
      {items.map((item, i) => (
        <div key={i} className="contents">
          {i > 0 && (
            <Reveal shown={i < visible} className="self-center text-xl text-brand-soft sm:text-2xl">
              <span className="sm:hidden">↓</span>
              <span className="hidden sm:inline">→</span>
            </Reveal>
          )}
          <Reveal shown={i < visible} className="rounded-2xl border border-canvas/15 bg-canvas/10 p-3 sm:flex-1 sm:p-4">
            <p className="text-[10px] font-bold tracking-[0.16em] text-brand-soft uppercase sm:text-xs">Step {i + 1}</p>
            <ItemText item={item} />
          </Reveal>
        </div>
      ))}
    </div>
  );
}

function Cycle({ items, visible }: { items: Item[]; visible: number }) {
  const n = Math.max(items.length, 1);
  const circumference = 2 * Math.PI * 36;
  return (
    <div className="relative mx-auto aspect-square h-full max-h-full max-w-full">
      <svg viewBox="0 0 100 100" className="absolute inset-0 size-full -rotate-90" aria-hidden="true">
        <circle cx="50" cy="50" r="36" fill="none" stroke="currentColor" strokeOpacity="0.15" strokeWidth="1.2" />
        <circle
          cx="50"
          cy="50"
          r="36"
          fill="none"
          className="stroke-brand-soft transition-[stroke-dashoffset] duration-700 motion-reduce:transition-none"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - Math.min(visible, n) / n)}
        />
      </svg>
      {items.map((item, i) => {
        const angle = (-90 + (360 * i) / n) * (Math.PI / 180);
        return (
          <div
            key={i}
            className="absolute w-[42%] -translate-x-1/2 -translate-y-1/2"
            style={{ left: `${50 + 36 * Math.cos(angle)}%`, top: `${50 + 36 * Math.sin(angle)}%` }}
          >
            <Reveal shown={i < visible} className="rounded-xl bg-brand p-2 text-center shadow-lg sm:p-3">
              <p className="text-xs font-semibold leading-tight sm:text-base">{item.label}</p>
              {item.detail && <p className="mt-0.5 hidden text-xs leading-snug text-canvas/80 sm:block">{item.detail}</p>}
            </Reveal>
          </div>
        );
      })}
    </div>
  );
}

function Compare({ items, visible }: { items: Item[]; visible: number }) {
  const groups = [...new Set(items.map((i) => i.group))].slice(0, 2);
  return (
    <div className="grid h-full grid-cols-2 gap-2 sm:gap-4">
      {groups.map((group, g) => (
        <div key={group} className={`rounded-2xl p-3 sm:p-4 ${g === 0 ? "bg-canvas/10" : "bg-brand/50"}`}>
          <p className="watch-in font-display text-base font-semibold sm:text-2xl">{group}</p>
          <div className="mt-2 space-y-2 sm:mt-3">
            {items.map((item, i) =>
              item.group === group ? (
                <Reveal key={i} shown={i < visible} className="rounded-xl bg-ink/40 p-2 sm:p-3">
                  <ItemText item={item} />
                </Reveal>
              ) : null,
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

function Timeline({ items, visible }: { items: Item[]; visible: number }) {
  return (
    <div className="relative flex h-full flex-col justify-center gap-3 border-l-2 border-canvas/20 pl-5 sm:flex-row sm:items-start sm:gap-2 sm:border-t-2 sm:border-l-0 sm:pt-6 sm:pl-0">
      {items.map((item, i) => (
        <Reveal key={i} shown={i < visible} className="relative sm:flex-1">
          <span className="absolute top-1.5 -left-[27px] size-3 rounded-full bg-brand-soft sm:-top-[31px] sm:left-0" aria-hidden="true" />
          {item.group && <p className="text-xs font-bold text-brand-soft sm:text-sm">{item.group}</p>}
          <ItemText item={item} />
        </Reveal>
      ))}
    </div>
  );
}

function Definition({ items, visible }: { items: Item[]; visible: number }) {
  const [term, ...rest] = items;
  if (!term) return null;
  return (
    <div className="flex h-full flex-col justify-center gap-4">
      <Reveal shown={visible > 0}>
        <p className="font-display text-3xl font-bold text-brand-soft sm:text-5xl">{term.label}</p>
        <p className="mt-3 max-w-2xl text-base leading-relaxed sm:text-2xl">{term.detail}</p>
      </Reveal>
      {rest.map((item, i) => (
        <Reveal key={i} shown={i + 1 < visible} className="max-w-2xl rounded-2xl bg-canvas/10 p-3 sm:p-4">
          <p className="text-xs font-bold tracking-[0.16em] text-brand-soft uppercase">{item.label}</p>
          <p className="mt-1 text-sm sm:text-lg">{item.detail}</p>
        </Reveal>
      ))}
    </div>
  );
}

function Equation({ items, visible }: { items: Item[]; visible: number }) {
  return (
    <div className="flex h-full flex-col justify-center gap-3 sm:gap-4">
      {items.map((item, i) => (
        <Reveal key={i} shown={i < visible} className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:gap-6">
          <p className="font-mono text-xl font-semibold text-brand-soft sm:text-4xl">{item.label}</p>
          {item.detail && <p className="text-sm text-canvas/80 sm:text-lg">{item.detail}</p>}
        </Reveal>
      ))}
    </div>
  );
}

function Analogy({ items, visible }: { items: Item[]; visible: number }) {
  return (
    <div className="flex h-full flex-col justify-center gap-2 sm:gap-3">
      <div className="grid grid-cols-[1fr_auto_1fr] gap-2 text-[10px] font-bold tracking-[0.16em] text-brand-soft uppercase sm:text-xs">
        <span>Think of it like</span>
        <span />
        <span>In your lesson</span>
      </div>
      {items.map((item, i) => (
        <Reveal key={i} shown={i < visible} className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
          <p className="rounded-xl bg-canvas/10 p-2 text-sm font-semibold sm:p-3 sm:text-lg">{item.label}</p>
          <span className="text-lg text-brand-soft" aria-hidden="true">
            ↔
          </span>
          <p className="rounded-xl bg-brand p-2 text-sm sm:p-3 sm:text-lg">{item.detail}</p>
        </Reveal>
      ))}
    </div>
  );
}

/** The student's own page, slowly zooming in, with the key points appearing beside it. */
function Slide({ scene, visible, time, documentId }: { scene: WatchScene; visible: number; time: number; documentId: string }) {
  return (
    <div className="grid h-full gap-3 sm:grid-cols-[3fr_2fr] sm:gap-5">
      <div className="watch-in min-h-0 overflow-hidden rounded-2xl bg-canvas shadow-xl">
        {/* eslint-disable-next-line @next/next/no-img-element -- a private page picture from the API */}
        <img
          src={`/api/documents/${documentId}/pages/${scene.page}`}
          alt={`Page ${scene.page} of your notes`}
          className="size-full object-contain transition-transform ease-linear motion-reduce:transition-none"
          style={{ transform: time > 0 ? "scale(1.12)" : "scale(1)", transitionDuration: `${Math.max(scene.duration, 1)}s` }}
        />
      </div>
      <div className="flex flex-col justify-center gap-2">
        <p className="text-xs font-semibold tracking-[0.16em] text-brand-soft uppercase">From your notes · page {scene.page}</p>
        {scene.items.map((item, i) => (
          <Reveal key={i} shown={i < visible} className="rounded-xl bg-canvas/10 px-3 py-2">
            <ItemText item={item} />
          </Reveal>
        ))}
      </div>
    </div>
  );
}
