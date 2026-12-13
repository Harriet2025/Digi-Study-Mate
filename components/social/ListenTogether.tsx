"use client";

import { Headphones, Pause, Play, Radio, RotateCcw, RotateCw, Sparkles } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, type EpisodeSummary, type ListenSession } from "@/lib/api";
import { formatSeconds } from "@/lib/useRecorder";
import { Button, ErrorNote, Spinner } from "@/components/ui";

const POLL_MS = 2000;
/** How far a listener may drift from the host before their player jumps to catch up. */
const DRIFT_SECONDS = 1.5;

/**
 * Listen together: one member (Premium) plays one of their audio lessons and everyone in the room
 * hears the same moment. The host plays, pauses and skips; listeners follow along.
 */
export default function ListenTogether({
  roomId,
  session,
  episodes,
  canStart,
  onChange,
}: {
  roomId: string;
  session: ListenSession | null;
  episodes: EpisodeSummary[];
  canStart: boolean;
  onChange: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  const start = async (episodeId: string) => {
    setStarting(true);
    setError(null);
    try {
      await api.startListening(roomId, episodeId);
      onChange();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't start the lesson.");
    }
    setStarting(false);
  };

  return (
    <section className="rounded-3xl border border-line bg-canvas p-6" aria-labelledby="listen-heading">
      <h2 id="listen-heading" className="flex items-center gap-2 font-display text-xl font-bold">
        <Headphones className="size-5 text-brand" aria-hidden="true" /> Listen together
      </h2>
      <p className="mt-1 text-sm text-subtle">One person plays an audio lesson and everyone in the room hears the same part at the same time.</p>

      {error && (
        <div className="mt-4">
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}

      {session ? (
        <Player key={session.sessionId} roomId={roomId} initial={session} onEnded={onChange} />
      ) : !canStart ? (
        <p className="mt-5 text-sm text-subtle">
          Nobody is playing a lesson right now. When someone starts one, it shows up here for you to join.{" "}
          <Link href="/premium" className="font-medium text-brand-deep underline-offset-2 hover:underline">
            Starting one is part of Premium.
          </Link>
        </p>
      ) : episodes.length === 0 ? (
        <p className="mt-5 text-sm text-subtle">Make an audio lesson first, then you can play it here for the room.</p>
      ) : (
        <form
          className="mt-5 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const id = new FormData(e.currentTarget).get("episode") as string;
            if (id) void start(id);
          }}
        >
          <select name="episode" aria-label="Choose an audio lesson to play" className="min-w-0 flex-1 rounded-full border border-line bg-white px-4 py-2.5 text-sm">
            {episodes.map((e) => (
              <option key={e.scriptId} value={e.scriptId}>
                {e.title}
              </option>
            ))}
          </select>
          <Button type="submit" disabled={starting} className="px-4">
            {starting ? <Spinner className="size-4" /> : <Radio className="size-4" aria-hidden="true" />} Start
          </Button>
        </form>
      )}
    </section>
  );
}

function Player({ roomId, initial, onEnded }: { roomId: string; initial: ListenSession; onEnded: () => void }) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [state, setState] = useState(initial);
  const [src, setSrc] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [joined, setJoined] = useState(false);
  const [current, setCurrent] = useState(initial.position);
  const host = state.isHost;
  const duration = state.durationSec || audioRef.current?.duration || 0;

  // The whole lesson as one file, so seeking works everywhere.
  useEffect(() => {
    let url: string | null = null;
    let cancelled = false;
    fetch(initial.audioUrl)
      .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status)))))
      .then((blob) => {
        if (cancelled) return;
        url = URL.createObjectURL(blob);
        setSrc(url);
      })
      .catch(() => !cancelled && setLoadError("Couldn't load the lesson audio. Check your connection and reopen the room."));
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [initial.audioUrl]);

  const send = useCallback(
    async (playing: boolean, position: number) => {
      try {
        setState(await api.controlListening(roomId, initial.sessionId, playing, position));
      } catch {
        /* the next poll shows the real state */
      }
    },
    [roomId, initial.sessionId],
  );

  // Everyone polls; the host also corrects the shared clock if it has drifted from their player.
  useEffect(() => {
    const tick = async () => {
      try {
        const next = await api.listening(roomId, initial.sessionId);
        if (next.ended) return onEnded();
        setState(next);
        const audio = audioRef.current;
        if (next.isHost && joined && audio && Math.abs(next.position - audio.currentTime) > DRIFT_SECONDS) {
          void send(!audio.paused, audio.currentTime);
        }
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) onEnded();
      }
    };
    const id = window.setInterval(tick, POLL_MS);
    return () => window.clearInterval(id);
  }, [roomId, initial.sessionId, joined, onEnded, send]);

  // Listeners follow the host.
  useEffect(() => {
    const audio = audioRef.current;
    if (host || !joined || !audio || !src) return;
    if (Math.abs(audio.currentTime - state.position) > (state.playing ? DRIFT_SECONDS : 0.5)) audio.currentTime = state.position;
    if (state.playing && audio.paused) audio.play().catch(() => setJoined(false));
    if (!state.playing && !audio.paused) audio.pause();
  }, [host, joined, src, state.playing, state.position]);

  const join = () => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.currentTime = state.position;
    setJoined(true);
    if (state.playing) audio.play().catch(() => setJoined(false));
  };

  const hostPlay = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (!joined) audio.currentTime = state.position;
    setJoined(true);
    if (audio.paused) {
      audio.play().then(() => send(true, audio.currentTime)).catch(() => undefined);
    } else {
      audio.pause();
      void send(false, audio.currentTime);
    }
  };

  const hostSeek = (to: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.currentTime = Math.max(0, Math.min(to, duration || to));
    void send(!audio.paused, audio.currentTime);
  };

  const end = async () => {
    audioRef.current?.pause();
    try {
      await api.endListening(roomId, initial.sessionId);
    } catch {
      /* already over */
    }
    onEnded();
  };

  const shown = joined ? current : state.position;

  return (
    <div className="mt-5 rounded-2xl bg-ink p-5 text-canvas">
      <audio
        ref={audioRef}
        src={src ?? undefined}
        preload="auto"
        onTimeUpdate={(e) => setCurrent(e.currentTarget.currentTime)}
        onEnded={() => host && void send(false, duration)}
      />
      <p className="flex items-center gap-2 text-xs font-semibold tracking-[0.16em] text-brand-soft uppercase">
        <span className={`size-2 rounded-full ${state.playing ? "bg-red-500 motion-safe:animate-pulse" : "bg-canvas/40"}`} aria-hidden="true" />
        {state.playing ? "Playing now" : "Paused"} · {host ? "you're hosting" : `hosted by ${state.hostName}`}
      </p>
      <p className="mt-2 font-display text-lg leading-snug font-semibold">{state.title}</p>

      <div className="mt-4">
        {host ? (
          <input
            type="range"
            min={0}
            max={Math.max(1, Math.round(duration))}
            step={1}
            value={Math.round(shown)}
            onChange={(e) => hostSeek(Number(e.target.value))}
            aria-label="Position in the lesson"
            className="w-full accent-brand-soft"
            disabled={!src}
          />
        ) : (
          <div className="h-1.5 overflow-hidden rounded-full bg-canvas/15" role="progressbar" aria-label="Position in the lesson" aria-valuemin={0} aria-valuemax={Math.round(duration)} aria-valuenow={Math.round(shown)}>
            <div className="h-full rounded-full bg-brand-soft" style={{ width: `${duration ? Math.min(100, (shown / duration) * 100) : 0}%` }} />
          </div>
        )}
        <p className="mt-1 flex justify-between text-xs text-canvas/70 tabular-nums">
          <span>{formatSeconds(Math.floor(shown))}</span>
          <span>{formatSeconds(Math.floor(duration))}</span>
        </p>
      </div>

      {loadError ? (
        <p className="mt-3 text-sm text-brand-soft">{loadError}</p>
      ) : !src ? (
        <p className="mt-3 flex items-center gap-2 text-sm text-canvas/70">
          <Spinner className="size-4" /> Loading the lesson…
        </p>
      ) : host ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => hostSeek(shown - 15)} className="rounded-full p-2 hover:bg-canvas/10" aria-label="Back 15 seconds">
            <RotateCcw className="size-5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={hostPlay}
            className="inline-flex items-center gap-2 rounded-full bg-canvas px-5 py-2.5 text-sm font-medium text-ink hover:bg-brand-soft"
          >
            {joined && state.playing ? <Pause className="size-4" aria-hidden="true" /> : <Play className="size-4" aria-hidden="true" />}
            {joined && state.playing ? "Pause for everyone" : "Play for everyone"}
          </button>
          <button type="button" onClick={() => hostSeek(shown + 15)} className="rounded-full p-2 hover:bg-canvas/10" aria-label="Forward 15 seconds">
            <RotateCw className="size-5" aria-hidden="true" />
          </button>
          <button type="button" onClick={end} className="ml-auto text-sm text-canvas/70 underline-offset-2 hover:text-canvas hover:underline">
            End for everyone
          </button>
        </div>
      ) : !joined ? (
        <button
          type="button"
          onClick={join}
          className="mt-3 inline-flex items-center gap-2 rounded-full bg-canvas px-5 py-2.5 text-sm font-medium text-ink hover:bg-brand-soft"
        >
          <Headphones className="size-4" aria-hidden="true" /> Join and listen
        </button>
      ) : (
        <p className="mt-3 flex items-center gap-2 text-sm text-canvas/80" aria-live="polite">
          <Sparkles className="size-4 text-brand-soft" aria-hidden="true" /> You&apos;re listening along. {state.hostName} controls play and pause.
        </p>
      )}

      <p className="mt-4 border-t border-canvas/10 pt-3 text-xs text-canvas/70">
        {state.listeners.length === 0 ? "Waiting for people to join…" : `Listening now: ${state.listeners.join(", ")}`}
      </p>
    </div>
  );
}
