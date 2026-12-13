"use client";

import { Captions, ChevronLeft, ChevronRight, Clapperboard, Maximize, Pause, Play, RotateCcw, Sparkles } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { useCurrentUser } from "@/components/auth/useCurrentUser";
import { api, ApiError, type GuideDetail, type WatchData, type WatchScene } from "@/lib/api";
import { Button, ErrorNote, LinkButton, ProgressBar } from "@/components/ui";
import { WatchStage } from "./WatchScenes";

const SPEEDS = [1, 1.25, 1.5];

/** Watch mode: the lesson as short animated scenes with a narrator. Made on request (Premium). */
export default function WatchTab({ guide }: { guide: GuideDetail }) {
  const user = useCurrentUser();
  const [watch, setWatch] = useState<WatchData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  const load = useCallback(async () => {
    try {
      setWatch(await api.watch(guide.guideId));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't load Watch mode.");
    }
  }, [guide.guideId]);

  useEffect(() => {
    load();
  }, [load]);

  // Keep the progress up to date while the video is being made.
  useEffect(() => {
    if (watch?.status !== "queued" && watch?.status !== "processing") return;
    const timer = window.setTimeout(load, 3000);
    return () => window.clearTimeout(timer);
  }, [watch, load]);

  const make = async (remake = false) => {
    setStarting(true);
    setError(null);
    try {
      setWatch(await api.makeWatch(guide.guideId, remake));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't start making the video.");
    } finally {
      setStarting(false);
    }
  };

  if (!watch) return error ? <ErrorNote onRetry={load}>{error}</ErrorNote> : <div className="aspect-video animate-pulse rounded-3xl bg-muted" />;

  if (watch.status === "ready" && watch.scenes.length > 0) {
    return (
      <div className="mx-auto max-w-4xl">
        <Player scenes={watch.scenes} documentId={watch.documentId} />
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm text-subtle">
          <p>Animated from your lesson. Diagrams are drawn as the narrator explains them.</p>
          <button type="button" onClick={() => make(true)} disabled={starting} className="font-medium text-brand-deep hover:underline disabled:opacity-50">
            Make it again
          </button>
        </div>
      </div>
    );
  }

  const busy = watch.status === "queued" || watch.status === "processing";
  return (
    <div className="mx-auto max-w-3xl">
      <div className="rounded-3xl bg-ink p-6 text-canvas sm:p-10">
        <span className="grid size-12 place-items-center rounded-2xl bg-canvas/10 text-brand-soft" aria-hidden="true">
          <Clapperboard className="size-6" />
        </span>
        <h2 className="mt-4 font-display text-3xl font-semibold">Watch “{guide.title}”</h2>
        <p className="mt-2 max-w-xl text-canvas/80">
          Your lesson as a short animated video: processes, cycles and comparisons are drawn step by step, and your own slides come to life,
          all while the narrator explains.
        </p>

        {busy ? (
          <div className="mt-8" aria-live="polite">
            <p className="text-sm font-medium">{watch.stageLabel ?? "Getting ready…"}</p>
            <ProgressBar value={watch.progress} className="mt-2 bg-canvas/20" />
            <p className="mt-2 text-xs text-canvas/60">This takes a few minutes. You can keep studying in another tab and come back.</p>
          </div>
        ) : user?.isPremium ? (
          <Button className="mt-8 px-6 py-3 text-base" onClick={() => make()} disabled={starting}>
            <Play className="size-4 fill-current" aria-hidden="true" /> {watch.status === "failed" ? "Try making the video again" : "Make the video"}
          </Button>
        ) : user ? (
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <LinkButton href="/premium" className="bg-canvas text-brand hover:bg-brand-soft">
              <Sparkles className="size-4" aria-hidden="true" /> Unlock Watch mode with Premium
            </LinkButton>
            <span className="text-sm text-canvas/70">From GH₵10 a week</span>
          </div>
        ) : null}
      </div>
      {(error || (watch.status === "failed" && watch.error)) && (
        <div className="mt-4">
          <ErrorNote>{error ?? watch.error}</ErrorNote>
        </div>
      )}
    </div>
  );
}

function Player({ scenes, documentId }: { scenes: WatchScene[]; documentId: string }) {
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [finished, setFinished] = useState(false);
  const [captions, setCaptions] = useState(true);
  const [speed, setSpeed] = useState(1);
  const audioRef = useRef<HTMLAudioElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const scene = scenes[index]!;

  // Smooth timing while playing (timeupdate only fires a few times a second).
  useEffect(() => {
    if (!playing) return;
    let id = 0;
    const tick = () => {
      setTime(audioRef.current?.currentTime ?? 0);
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [playing]);

  useEffect(() => {
    if (audioRef.current) audioRef.current.playbackRate = speed;
  }, [speed, index]);

  const goTo = (i: number, autoplay = playing) => {
    const next = Math.max(0, Math.min(scenes.length - 1, i));
    setIndex(next);
    setTime(0);
    setFinished(false);
    // The new source loads after render; play once it can.
    window.setTimeout(() => {
      const audio = audioRef.current;
      if (!audio) return;
      audio.currentTime = 0;
      audio.playbackRate = speed;
      if (autoplay) void audio.play().catch(() => setPlaying(false));
    }, 0);
  };

  const toggle = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (finished) {
      setFinished(false);
      goTo(0, true);
      return;
    }
    if (audio.paused) void audio.play().catch(() => setPlaying(false));
    else audio.pause();
  };

  const visible = scene.cues.filter((c) => time >= c - 0.05).length;
  const caption = visible === 0 ? scene.intro : scene.items[visible - 1]?.say;

  return (
    <div>
      <div ref={frameRef} className="relative overflow-hidden rounded-3xl bg-ink text-canvas shadow-xl [&:fullscreen]:rounded-none">
        <button type="button" onClick={toggle} className="block w-full text-left" aria-label={playing ? "Pause" : "Play"}>
          <WatchStage key={index} scene={scene} visible={visible} time={time} documentId={documentId} />
        </button>
        {captions && caption && (
          <p className="pointer-events-none absolute inset-x-4 bottom-4 mx-auto w-fit max-w-3xl rounded-xl bg-ink/80 px-4 py-2 text-center text-sm leading-snug sm:text-base">
            {caption}
          </p>
        )}
        {(!playing || finished) && (
          <button
            type="button"
            onClick={toggle}
            aria-label={finished ? "Watch again" : "Play"}
            className="absolute top-1/2 left-1/2 grid size-16 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-brand text-white shadow-xl transition hover:scale-105 hover:bg-brand-deep"
          >
            {finished ? <RotateCcw className="size-7" aria-hidden="true" /> : <Play className="ml-1 size-7 fill-current" aria-hidden="true" />}
          </button>
        )}
        <audio
          ref={audioRef}
          src={scene.audio}
          preload="auto"
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => {
            if (index < scenes.length - 1) goTo(index + 1, true);
            else {
              setPlaying(false);
              setFinished(true);
              setTime(scene.duration);
            }
          }}
        />
      </div>

      {/* Scene bar */}
      <div className="mt-3 flex gap-1" role="group" aria-label="Scenes">
        {scenes.map((s, i) => (
          <button
            key={i}
            type="button"
            onClick={() => goTo(i)}
            aria-label={`Scene ${i + 1}: ${s.heading}`}
            aria-current={i === index ? "step" : undefined}
            className="h-2 flex-1 overflow-hidden rounded-full bg-line"
          >
            <span
              className="block h-full rounded-full bg-brand"
              style={{ width: i < index ? "100%" : i === index ? `${Math.min(100, (time / Math.max(s.duration, 0.1)) * 100)}%` : "0%" }}
            />
          </button>
        ))}
      </div>

      {/* Controls */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <IconButton label="Previous scene" onClick={() => goTo(index - 1)} disabled={index === 0}>
            <ChevronLeft className="size-5" />
          </IconButton>
          <button
            type="button"
            onClick={toggle}
            className="inline-flex items-center gap-2 rounded-full bg-ink px-4 py-2 text-sm font-medium text-canvas hover:bg-ink/85"
          >
            {playing ? <Pause className="size-4" aria-hidden="true" /> : <Play className="size-4 fill-current" aria-hidden="true" />}
            {playing ? "Pause" : finished ? "Watch again" : "Play"}
          </button>
          <IconButton label="Next scene" onClick={() => goTo(index + 1)} disabled={index === scenes.length - 1}>
            <ChevronRight className="size-5" />
          </IconButton>
          <span className="ml-2 text-sm text-subtle">
            {index + 1} / {scenes.length} · {scene.heading}
          </span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setSpeed(SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length]!)}
            className="rounded-full px-3 py-2 text-sm font-semibold tabular-nums hover:bg-muted"
            aria-label={`Playback speed ${speed} times`}
          >
            {speed}×
          </button>
          <IconButton label={captions ? "Hide captions" : "Show captions"} onClick={() => setCaptions((c) => !c)} pressed={captions}>
            <Captions className="size-5" />
          </IconButton>
          <IconButton label="Full screen" onClick={() => void frameRef.current?.requestFullscreen?.()}>
            <Maximize className="size-5" />
          </IconButton>
        </div>
      </div>
    </div>
  );
}

function IconButton({
  label,
  onClick,
  disabled,
  pressed,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  pressed?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      className={`grid size-10 place-items-center rounded-full transition hover:bg-muted disabled:opacity-40 ${pressed ? "text-brand" : "text-ink"}`}
    >
      {children}
    </button>
  );
}
