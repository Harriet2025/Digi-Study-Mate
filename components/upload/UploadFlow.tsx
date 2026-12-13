"use client";

import {
  BookOpenText,
  Camera,
  FileText,
  Images,
  Layers,
  type LucideIcon,
  MessageCircleQuestion,
  Network,
  PlayCircle,
  Plus,
  Sparkles,
  Trophy,
  X,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  api,
  ApiError,
  isPhoto,
  LANGUAGE_OPTIONS,
  LEVEL_OPTIONS,
  MAX_FILE_BYTES,
  MAX_FILES,
  MAX_PHOTO_BYTES,
  MAX_PHOTOS,
  STYLE_OPTIONS,
  UPGRADE_EVENT,
  unitOf,
  uploadNotes,
  type LessonLanguage,
  type LessonLevel,
  type LessonStyle,
  type UploadedDocument,
} from "@/lib/api";
import { Button, Card, ChoiceGroup, ErrorNote, Icons, LoadingBlock, ProgressBar, Spinner } from "@/components/ui";

/** Above this many pages, the lesson is made from notes read in parts (slower on the free AI plan, but covers everything). */
const LONG_NOTES_PAGES = 30;
const LENGTHS = [
  { value: 3, label: "3 min", hint: "Quick listen" },
  { value: 5, label: "5 min", hint: "One topic" },
  { value: 10, label: "10 min", hint: "A section" },
  { value: 15, label: "15 min", hint: "Go deeper" },
];

type Step = "pick" | "uploading" | "configure";

/** Why a file can't be added, or null if it can. */
function problemWith(file: File): string | null {
  if (isPhoto(file)) return file.size > MAX_PHOTO_BYTES ? `“${file.name}” is larger than 15 MB.` : null;
  const ext = file.name.split(".").pop()?.toLowerCase();
  if (ext === "ppt") return `“${file.name}” is an old .ppt file. Save it as .pptx and add it again.`;
  if (ext !== "pdf" && ext !== "pptx") return `“${file.name}” isn't a PDF, PowerPoint (.pptx) or photo.`;
  return file.size > MAX_FILE_BYTES ? `“${file.name}” is larger than 25 MB. Try splitting it.` : null;
}

export default function UploadFlow({ initialDocumentId }: { initialDocumentId?: string }) {
  const [step, setStep] = useState<Step>(initialDocumentId ? "configure" : "pick");
  const [files, setFiles] = useState<File[]>([]);
  const [doc, setDoc] = useState<UploadedDocument | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState({ fraction: 0, label: "" });
  // How much this account can add to one set of notes (free accounts have less than Premium).
  const [allowance, setAllowance] = useState({ files: MAX_FILES, photos: MAX_PHOTOS, free: false });

  useEffect(() => {
    api
      .billing()
      .then((b) => setAllowance({ files: b.limits.yours.files_per_upload, photos: b.limits.yours.photos_per_upload, free: b.plan === "free" }))
      .catch(() => {});
  }, []);

  // Coming from the library with an existing document.
  useEffect(() => {
    if (!initialDocumentId) return;
    api
      .document(initialDocumentId)
      .then(setDoc)
      .catch((err: unknown) => {
        setError(err instanceof ApiError ? err.message : "That document couldn't be loaded.");
        setStep("pick");
      });
  }, [initialDocumentId]);

  // While photos are being read in the background, keep the count up to date.
  useEffect(() => {
    if (doc?.status !== "processing") return;
    const timer = window.setTimeout(() => {
      api.document(doc.documentId).then(setDoc).catch(() => undefined);
    }, 4000);
    return () => window.clearTimeout(timer);
  }, [doc]);

  const addFiles = (picked: File[]) => {
    setError(null);
    const problems = picked.map(problemWith).filter((p): p is string => p !== null);
    const ok = picked.filter((f) => problemWith(f) === null);
    const next = [...files, ...ok];
    const photos = next.filter(isPhoto).length;
    const over =
      next.length - photos > allowance.files
        ? `${allowance.free ? "Free accounts can add" : "Add"} up to ${allowance.files} PDF or PowerPoint files to one set of notes.`
        : photos > allowance.photos
          ? `${allowance.free ? "Free accounts can add" : "Add"} up to ${allowance.photos} photos to one set of notes.`
          : null;
    if (over) {
      if (allowance.free) window.dispatchEvent(new CustomEvent(UPGRADE_EVENT, { detail: { message: `${over} Go Premium to add more.` } }));
      return setError(over);
    }
    setFiles(next);
    if (problems.length) setError(problems.join(" "));
  };

  const startUpload = async () => {
    if (!files.length) return;
    setError(null);
    setProgress({ fraction: 0, label: "Starting…" });
    setStep("uploading");
    try {
      setDoc(await uploadNotes(files, (fraction, label) => setProgress({ fraction, label })));
      setFiles([]);
      setStep("configure");
    } catch (err) {
      setError(err instanceof Error ? err.message : "The upload failed. Please try again.");
      setStep("pick");
    }
  };

  return (
    <div className="space-y-6">
      <Stepper current={step === "configure" ? 2 : 1} />
      {error && <ErrorNote>{error}</ErrorNote>}
      {step === "pick" && (
        <>
          <DropZone onFiles={addFiles} compact={files.length > 0} maxPhotos={allowance.photos} />
          {files.length > 0 && (
            <SelectedFiles
              files={files}
              onRemove={(i) => setFiles(files.filter((_, j) => j !== i))}
              onRemovePhotos={() => setFiles(files.filter((f) => !isPhoto(f)))}
              onUpload={startUpload}
            />
          )}
        </>
      )}
      {step === "uploading" && <UploadingCard label={progress.label} fraction={progress.fraction} />}
      {step === "configure" &&
        (doc ? (
          <LessonForm
            doc={doc}
            onChangeFile={() => {
              setDoc(null);
              setStep("pick");
            }}
          />
        ) : (
          <LoadingBlock label="Loading your document…" />
        ))}
    </div>
  );
}

function Stepper({ current }: { current: 1 | 2 }) {
  const steps = ["Upload", "Set up your lesson", "Study"];
  return (
    <ol className="flex items-center gap-2 text-sm" aria-label="Progress">
      {steps.map((label, i) => {
        const n = i + 1;
        const state = n < current ? "done" : n === current ? "current" : "todo";
        return (
          <li key={label} className="flex items-center gap-2" aria-current={state === "current" ? "step" : undefined}>
            <span
              className={`grid size-7 place-items-center rounded-full text-xs font-semibold ${
                state === "done" ? "bg-success text-white" : state === "current" ? "bg-brand text-white" : "bg-muted text-subtle"
              }`}
            >
              {state === "done" ? "✓" : n}
            </span>
            <span className={state === "todo" ? "text-subtle" : "font-medium"}>{label}</span>
            {n < steps.length && <span className="mx-1 h-px w-6 bg-line sm:w-10" aria-hidden="true" />}
          </li>
        );
      })}
    </ol>
  );
}

function DropZone({ onFiles, compact, maxPhotos }: { onFiles: (files: File[]) => void; compact: boolean; maxPhotos: number }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const photoRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        if (e.dataTransfer.files.length) onFiles([...e.dataTransfer.files]);
      }}
      className={`relative flex flex-col items-center rounded-2xl border-2 border-dashed px-6 text-center transition ${compact ? "py-8" : "py-16"} ${
        dragging ? "border-brand bg-brand-soft/40" : "border-line bg-muted/40 hover:border-brand/50"
      }`}
    >
      {!compact && (
        <>
          <div className="grid size-16 place-items-center rounded-2xl bg-brand text-white shadow-md shadow-brand/25">{Icons.upload}</div>
          <h2 className="mt-5 font-display text-2xl font-semibold">Add your slides or notes</h2>
          <p className="mt-2 text-subtle">PDFs, PowerPoints or photos of the slides. Add as many as the topic needs.</p>
        </>
      )}
      <div className={`flex flex-col gap-2 sm:flex-row ${compact ? "" : "mt-6"}`}>
        <Button variant={compact ? "secondary" : "primary"} onClick={() => inputRef.current?.click()}>
          {compact ? <Plus className="size-4" aria-hidden="true" /> : <FileText className="size-4" aria-hidden="true" />}
          {compact ? "Add more files" : "Choose files"}
        </Button>
        <Button variant="secondary" onClick={() => photoRef.current?.click()}>
          <Camera className="size-4" aria-hidden="true" /> {compact ? "Add photos" : "Photos of slides"}
        </Button>
      </div>
      <input
        ref={photoRef}
        type="file"
        accept="image/*"
        multiple
        className="sr-only"
        onChange={(e) => {
          if (e.target.files?.length) onFiles([...e.target.files]);
          e.target.value = "";
        }}
      />
      <input
        ref={inputRef}
        type="file"
        multiple
        accept=".pdf,.pptx,application/pdf,application/vnd.openxmlformats-officedocument.presentationml.presentation,image/*"
        className="sr-only"
        onChange={(e) => {
          if (e.target.files?.length) onFiles([...e.target.files]);
          e.target.value = "";
        }}
      />
      {!compact && (
        <ul className="mt-8 flex flex-wrap justify-center gap-x-6 gap-y-2 text-xs text-subtle">
          <li>Several PDFs or .pptx, up to 25 MB each</li>
          <li>Up to {maxPhotos} photos</li>
          <li>Combined into one lesson</li>
        </ul>
      )}
    </div>
  );
}

function formatSize(bytes: number): string {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** The files picked so far, in the order they'll appear in the notes; photos are summarised as one row. */
function SelectedFiles({
  files,
  onRemove,
  onRemovePhotos,
  onUpload,
}: {
  files: File[];
  onRemove: (index: number) => void;
  onRemovePhotos: () => void;
  onUpload: () => void;
}) {
  const photos = files.filter(isPhoto);
  const documents = files.map((f, i) => ({ f, i })).filter(({ f }) => !isPhoto(f));
  const parts = [documents.length && `${documents.length} file${documents.length === 1 ? "" : "s"}`, photos.length && `${photos.length} photo${photos.length === 1 ? "" : "s"}`].filter(Boolean);
  return (
    <Card className="space-y-4">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="font-display text-lg font-semibold">Ready to upload</h2>
        <p className="text-sm text-subtle">{parts.join(" and ")}</p>
      </div>
      <ul className="divide-y divide-line rounded-2xl border border-line">
        {documents.map(({ f, i }) => (
          <li key={`${f.name}-${i}`} className="flex items-center gap-3 px-4 py-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-brand-soft text-[10px] font-bold text-brand-deep uppercase">
              {f.name.split(".").pop()}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{f.name}</span>
              <span className="block text-xs text-subtle">{formatSize(f.size)}</span>
            </span>
            <button
              type="button"
              onClick={() => onRemove(i)}
              aria-label={`Remove ${f.name}`}
              className="grid size-9 place-items-center rounded-full text-subtle transition hover:bg-brand-soft hover:text-brand-deep"
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          </li>
        ))}
        {photos.length > 0 && (
          <li className="flex items-center gap-3 px-4 py-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand-deep">
              <Images className="size-4" aria-hidden="true" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-medium">
                {photos.length} photo{photos.length === 1 ? "" : "s"}
              </span>
              <span className="block text-xs text-subtle">Each photo becomes a page, read by the AI after uploading</span>
            </span>
            <button
              type="button"
              onClick={onRemovePhotos}
              aria-label="Remove all photos"
              className="grid size-9 place-items-center rounded-full text-subtle transition hover:bg-brand-soft hover:text-brand-deep"
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          </li>
        )}
      </ul>
      <div className="flex justify-end">
        <Button onClick={onUpload} className="px-7 py-3 text-base">
          <Sparkles className="size-4" aria-hidden="true" /> {files.length === 1 ? "Upload" : `Upload all ${files.length}`}
        </Button>
      </div>
    </Card>
  );
}

function UploadingCard({ label, fraction }: { label: string; fraction: number }) {
  return (
    <Card className="py-10 text-center">
      <Spinner className="mx-auto size-8 text-brand" />
      <p className="mt-4 font-display text-xl font-semibold">Uploading your notes…</p>
      <p className="mt-1 text-sm text-subtle">{label}</p>
      <ProgressBar value={fraction * 100} className="mx-auto mt-6 max-w-sm" />
      <p className="mt-3 text-xs text-subtle">Keep this page open until the upload finishes.</p>
    </Card>
  );
}

function LessonForm({ doc, onChangeFile }: { doc: UploadedDocument; onChangeFile: () => void }) {
  const router = useRouter();
  const unit = unitOf(doc.sourceType);
  const [title, setTitle] = useState(doc.filename.replace(/\.(pdf|pptx)$/i, ""));
  const [pageStart, setPageStart] = useState(1);
  // The whole set of notes by default: long notes are read in parts, so the lesson can cover all of them.
  const [pageEnd, setPageEnd] = useState(doc.pageCount);
  const [retrying, setRetrying] = useState(false);
  const [minutes, setMinutes] = useState(5);
  const [style, setStyle] = useState<LessonStyle>("standard");
  const [level, setLevel] = useState<LessonLevel>("intermediate");
  const [language, setLanguage] = useState<LessonLanguage>("en");
  const [withAudio, setWithAudio] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pageCount = Math.max(0, pageEnd - pageStart + 1);
  const rangeValid = pageStart >= 1 && pageEnd >= pageStart && pageEnd <= doc.pageCount;
  const reading = doc.status === "processing";
  const failed = doc.status === "failed";

  const retry = async () => {
    setRetrying(true);
    try {
      await api.retryDocument(doc.documentId);
      window.location.reload();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't try again. Please upload the photos again.");
      setRetrying(false);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rangeValid || failed) return;
    setSubmitting(true);
    setError(null);
    try {
      const guide = await api.createGuide({
        documentId: doc.documentId,
        pageStart,
        pageEnd,
        title: title.trim() || undefined,
        level,
        language,
      });
      if (withAudio) {
        // The audio version is made alongside and appears in the study space's Listen tab.
        await api
          .createEpisode({
            documentId: doc.documentId,
            pageStart,
            pageEnd,
            targetMinutes: minutes,
            title: title.trim() || undefined,
            style,
            level,
            language,
            guideId: guide.guideId,
          })
          .catch(() => undefined); // the study space still works without it
      }
      router.push(`/study/${guide.guideId}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't start the lesson. Please try again.");
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-6">
      <Card className="space-y-4">
        <div className="flex items-center gap-4">
          <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-brand-soft text-sm font-bold text-brand-deep uppercase">
            {doc.sourceType === "images" ? (
              <Camera className="size-5" aria-hidden="true" />
            ) : doc.sourceType === "combined" ? (
              <Layers className="size-5" aria-hidden="true" />
            ) : (
              doc.sourceType
            )}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate font-semibold">{doc.filename}</p>
            <p className="text-sm text-subtle">
              {doc.pageCount} {unit}
              {doc.pageCount === 1 ? "" : "s"}
              {reading ? " · reading your photos" : failed ? "" : " ready"}
              {(doc.parts?.length ?? 0) > 1 && ` · from ${doc.parts!.length} files`}
            </p>
          </div>
          <Button variant="ghost" onClick={onChangeFile}>
            Start again
          </Button>
        </div>
        {reading && (
          <div className="rounded-2xl bg-muted/60 px-4 py-3 text-sm">
            <p className="flex items-center gap-2 font-medium">
              <Spinner className="size-4 text-brand" />
              Reading your photos: {doc.photosRead ?? 0} of {doc.photoCount ?? doc.pageCount}
            </p>
            <ProgressBar value={doc.progress} className="mt-2" />
            <p className="mt-2 text-subtle">
              This can take a few minutes for a lot of photos. Set up your lesson now: it starts as soon as they&apos;re read, and you
              can leave this page.
            </p>
          </div>
        )}
        {failed && (
          <ErrorNote onRetry={retrying ? undefined : retry}>{doc.error ?? "Your notes couldn't be read."}</ErrorNote>
        )}
      </Card>

      <Card className="space-y-7">
        <div>
          <label htmlFor="title" className="mb-2 block text-sm font-semibold">
            Lesson title
          </label>
          <input
            id="title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={300}
            className="w-full rounded-2xl border border-line bg-white px-4 py-3 focus:border-brand focus:ring-2 focus:ring-brand/30 focus:outline-none"
          />
        </div>

        <fieldset>
          <legend className="mb-2 text-sm font-semibold">Which {unit}s should this lesson cover?</legend>
          <div className="flex flex-wrap items-center gap-3">
            <NumberField label={`From ${unit}`} value={pageStart} min={1} max={doc.pageCount} onChange={setPageStart} />
            <span className="text-subtle" aria-hidden="true">to</span>
            <NumberField label={`To ${unit}`} value={pageEnd} min={pageStart} max={doc.pageCount} onChange={setPageEnd} />
            <span className="text-sm text-subtle">
              of {doc.pageCount} · <span className="font-medium text-ink">{pageCount} {unit}{pageCount === 1 ? "" : "s"}</span>
            </span>
          </div>
          {!rangeValid && <p className="mt-2 text-sm text-brand-deep">Choose a range between 1 and {doc.pageCount}.</p>}
          {rangeValid && pageCount > LONG_NOTES_PAGES && (
            <p className="mt-2 text-sm text-subtle">
              Long notes take a few extra minutes: Study Mate reads them in parts so your lesson covers all {pageCount} {unit}s.
            </p>
          )}
        </fieldset>

        <ChoiceGroup label="Your level" value={level} onChange={setLevel} options={LEVEL_OPTIONS} columns={3} />

        <div>
          <label htmlFor="language" className="mb-2 block text-sm font-semibold">
            Language
          </label>
          <select
            id="language"
            value={language}
            onChange={(e) => setLanguage(e.target.value as LessonLanguage)}
            className="w-full rounded-2xl border border-line bg-white px-4 py-3 sm:w-64"
          >
            {LANGUAGE_OPTIONS.map((l) => (
              <option key={l.value} value={l.value}>
                {l.label}
              </option>
            ))}
          </select>
          <p className="mt-1.5 text-xs text-subtle">Your lesson can be in another language, even if your notes are in English.</p>
        </div>
      </Card>

      <Card className="space-y-5 bg-muted/50">
        <p className="text-sm font-semibold">You&apos;ll get</p>
        <ul className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
          {[
            [BookOpenText, "A step-by-step lesson in simple language"],
            [Network, "Diagrams, analogies and worked examples"],
            [MessageCircleQuestion, "A tutor to answer your questions"],
            [Layers, "Flashcards with spaced repetition"],
            [Trophy, "A final quiz that rates you"],
            [PlayCircle, "Videos and reading to go further"],
          ].map(([Icon, text]) => {
            const I = Icon as LucideIcon;
            return (
              <li key={text as string} className="flex items-center gap-2">
                <I className="size-4 shrink-0 text-brand" aria-hidden="true" />
                {text as string}
              </li>
            );
          })}
        </ul>
        <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-line bg-canvas px-4 py-3">
          <input type="checkbox" checked={withAudio} onChange={(e) => setWithAudio(e.target.checked)} className="mt-1 size-4 accent-brand" />
          <span>
            <span className="block font-semibold">Also make an audio version with Alex &amp; Sam</span>
            <span className="block text-sm text-subtle">A podcast-style lesson for listening on the go. Uses ElevenLabs voice credit.</span>
          </span>
        </label>
        {withAudio && (
          <div className="space-y-5">
            <ChoiceGroup label="Audio length" value={minutes} onChange={setMinutes} options={LENGTHS} />
            <ChoiceGroup label="Audio style" value={style} onChange={setStyle} options={STYLE_OPTIONS} />
          </div>
        )}
      </Card>

      {error && <ErrorNote>{error}</ErrorNote>}

      <div className="flex flex-col-reverse items-stretch gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Link
          hidden={reading || failed}
          href={`/practice?documentId=${doc.documentId}&pageStart=${pageStart}&pageEnd=${pageEnd}`}
          className="text-center text-sm font-medium text-brand-deep underline-offset-4 hover:underline"
        >
          Practise likely questions on these {unit}s instead
        </Link>
        <Button type="submit" disabled={submitting || !rangeValid || failed} className="px-7 py-3 text-base">
          {submitting ? <Spinner className="size-4" /> : <Sparkles className="size-4" aria-hidden="true" />}
          {submitting ? "Starting…" : "Create my study space"}
        </Button>
      </div>
    </form>
  );
}

function NumberField({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (n: number) => void;
}) {
  return (
    <label className="flex flex-col">
      <span className="sr-only">{label}</span>
      <input
        type="number"
        inputMode="numeric"
        value={value}
        min={min}
        max={max}
        onChange={(e) => onChange(Number(e.target.value) || 0)}
        className="w-24 rounded-2xl border border-line bg-white px-4 py-3 text-center tabular-nums focus:border-brand focus:ring-2 focus:ring-brand/30 focus:outline-none"
      />
    </label>
  );
}
