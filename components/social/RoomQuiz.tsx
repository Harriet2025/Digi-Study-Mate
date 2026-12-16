"use client";

import { FileUp, FolderOpen, Swords, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Spinner } from "@/components/ui";
import { api, ApiError, fileProblem, UPGRADE_EVENT, uploadNotes, type GuideSummary, type UploadedDocument } from "@/lib/api";

const COUNTS = [5, 10, 15, 20];
const SECONDS = [15, 20, 30, 45];
/** Photos are read by the AI after uploading; check on them this often. */
const READ_POLL_MS = 3000;

const FIELD = "min-w-0 rounded-full border border-canvas/20 bg-canvas/10 px-4 py-2.5 text-sm text-canvas disabled:opacity-60";

/** Waits until notes made from photos have been read. PDFs and PowerPoints are ready straight away. */
async function whenRead(doc: UploadedDocument, onProgress: (label: string) => void): Promise<UploadedDocument> {
  let current = doc;
  while (current.status === "processing") {
    onProgress(`Reading your photos… ${current.photosRead ?? 0} of ${current.photoCount ?? 0}`);
    await new Promise((resolve) => window.setTimeout(resolve, READ_POLL_MS));
    current = await api.document(current.documentId);
  }
  if (current.status !== "ready") throw new ApiError(current.error ?? "Those files couldn't be read. Try uploading them again.", 422, "UNREADABLE");
  return current;
}

/** Start a quiz for the room: upload notes (or pick a file already uploaded) and the AI writes the questions. */
export default function RoomQuiz({
  roomId,
  canHost,
  documents,
  guides,
}: {
  roomId: string;
  canHost: boolean;
  documents: UploadedDocument[];
  guides: GuideSummary[];
}) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [source, setSource] = useState<"upload" | "library">("upload");
  const [files, setFiles] = useState<File[]>([]);
  /** Files uploaded in an attempt that then failed, so trying again doesn't upload them twice. */
  const [uploaded, setUploaded] = useState<UploadedDocument | null>(null);
  const [picked, setPicked] = useState("");
  const [count, setCount] = useState(10);
  const [seconds, setSeconds] = useState(20);
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const library = documents.length + guides.length > 0;
  const busy = progress !== null;
  const fromLesson = source === "library" && picked.startsWith("guide:");
  const ready = source === "upload" ? files.length > 0 : picked !== "";

  const changeFiles = (next: File[]) => {
    setFiles(next);
    setUploaded(null);
  };

  const add = (chosen: File[]) => {
    const problems = chosen.map(fileProblem).filter((p): p is string => p !== null);
    setError(problems.length ? problems.join(" ") : null);
    const usable = chosen.filter((f) => fileProblem(f) === null);
    if (usable.length) changeFiles([...files, ...usable]);
  };

  const start = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready || busy) return;
    // Ask before uploading anything, rather than after.
    if (!canHost) {
      window.dispatchEvent(new CustomEvent(UPGRADE_EVENT, { detail: { message: "Hosting a quiz is part of Premium. Joining one is always free." } }));
      return;
    }
    setError(null);
    setProgress("Starting…");
    try {
      const [kind, id] = source === "library" ? picked.split(":") : ["file", ""];
      let battle;
      if (kind === "guide") {
        battle = await api.createBattle({ guideId: id!, roomId, secondsPerQuestion: seconds });
      } else {
        let documentId = id!;
        if (source === "upload") {
          const sent = uploaded ?? (await uploadNotes(files, (fraction, label) => setProgress(`${label} · ${Math.round(fraction * 100)}%`)));
          setUploaded(sent);
          documentId = (await whenRead(sent, setProgress)).documentId;
        }
        setProgress("Opening the quiz…");
        battle = await api.createBattle({ documentId, questionCount: count, roomId, secondsPerQuestion: seconds });
      }
      router.push(`/battle/${battle.code}`);
    } catch (err) {
      if (err instanceof ApiError && err.code === "UNREADABLE") setUploaded(null);
      setError(err instanceof Error ? err.message : "Couldn't start the quiz. Please try again.");
      setProgress(null);
    }
  };

  return (
    <form onSubmit={start} className="relative mt-5 space-y-4">
      <div role="group" aria-label="Where the questions come from" className="grid grid-cols-2 gap-1 rounded-full bg-canvas/10 p-1 text-sm font-medium">
        {(
          [
            ["upload", "Upload a file", FileUp],
            ["library", "Choose a file", FolderOpen],
          ] as const
        ).map(([value, label, Icon]) => (
          <button
            key={value}
            type="button"
            aria-pressed={source === value}
            disabled={busy}
            onClick={() => {
              setSource(value);
              setError(null);
            }}
            className={`inline-flex items-center justify-center gap-2 rounded-full px-3 py-2 transition ${source === value ? "bg-canvas text-ink" : "text-canvas/80 hover:text-canvas"}`}
          >
            <Icon className="size-4" aria-hidden="true" /> {label}
          </button>
        ))}
      </div>

      {source === "upload" ? (
        <div>
          <button
            type="button"
            disabled={busy}
            onClick={() => inputRef.current?.click()}
            className="w-full rounded-2xl border border-dashed border-canvas/30 px-4 py-5 text-sm hover:border-canvas/60 hover:bg-canvas/5 disabled:opacity-60"
          >
            <span className="block font-medium">{files.length ? "Add another file" : "Choose notes to quiz on"}</span>
            <span className="mt-0.5 block text-canvas/70">PDF, PowerPoint or photos of notes</span>
          </button>
          <input
            ref={inputRef}
            type="file"
            multiple
            accept=".pdf,.pptx,application/pdf,application/vnd.openxmlformats-officedocument.presentationml.presentation,image/*"
            className="hidden"
            aria-label="Files to make the quiz from"
            onChange={(e) => {
              if (e.target.files?.length) add([...e.target.files]);
              e.target.value = "";
            }}
          />
          {files.length > 0 && (
            <ul className="mt-2 space-y-1.5">
              {files.map((f, i) => (
                <li key={`${f.name}-${i}`} className="flex items-center gap-2 rounded-xl bg-canvas/10 py-1.5 pr-1.5 pl-3 text-sm">
                  <span className="min-w-0 flex-1 truncate">{f.name}</span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => changeFiles(files.filter((_, j) => j !== i))}
                    aria-label={`Remove ${f.name}`}
                    className="grid size-8 place-items-center rounded-full hover:bg-canvas/10"
                  >
                    <X className="size-4" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : library ? (
        <select value={picked} disabled={busy} onChange={(e) => setPicked(e.target.value)} aria-label="Choose what to quiz on" className={`${FIELD} w-full`}>
          <option value="" className="text-ink">
            Choose a file or lesson…
          </option>
          {documents.length > 0 && (
            <optgroup label="Your files (the AI writes new questions)" className="text-ink">
              {documents.map((d) => (
                <option key={d.documentId} value={`file:${d.documentId}`}>
                  {d.filename}
                </option>
              ))}
            </optgroup>
          )}
          {guides.length > 0 && (
            <optgroup label="Your lessons (uses the lesson's quiz)" className="text-ink">
              {guides.map((g) => (
                <option key={g.guideId} value={`guide:${g.guideId}`}>
                  {g.title}
                </option>
              ))}
            </optgroup>
          )}
        </select>
      ) : (
        <p className="text-sm text-canvas/70">You haven&apos;t uploaded anything yet. Upload a file to start a quiz.</p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {!fromLesson && (
          <select value={count} disabled={busy} onChange={(e) => setCount(Number(e.target.value))} aria-label="Number of questions" className={FIELD}>
            {COUNTS.map((n) => (
              <option key={n} value={n} className="text-ink">
                {n} questions
              </option>
            ))}
          </select>
        )}
        <select value={seconds} disabled={busy} onChange={(e) => setSeconds(Number(e.target.value))} aria-label="Time for each question" className={FIELD}>
          {SECONDS.map((n) => (
            <option key={n} value={n} className="text-ink">
              {n} seconds each
            </option>
          ))}
        </select>
        <button
          type="submit"
          disabled={!ready || busy}
          className="ml-auto inline-flex items-center gap-2 rounded-full bg-canvas px-5 py-2.5 text-sm font-medium text-ink hover:bg-brand-soft disabled:opacity-60"
        >
          {busy ? <Spinner className="size-4" /> : <Swords className="size-4" aria-hidden="true" />} Start quiz
        </button>
      </div>

      {progress && (
        <p className="text-sm text-canvas/80" aria-live="polite">
          {progress}
        </p>
      )}
      {error && (
        <p role="alert" className="rounded-xl bg-canvas px-3 py-2 text-sm text-brand-deep">
          {error}
        </p>
      )}
    </form>
  );
}
