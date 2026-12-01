"use client";
import { ClientForm } from "../ui/client-form";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { mediaApi, type DeleteMediaResult } from "@/lib/api/admin";
import { toApiError } from "@/lib/api-client";
import { uploadImageFiles } from "@/lib/media-upload";
import { useMutation } from "@/lib/use-mutation";
import { Alert, Badge, Button, Field, Select, Textarea } from "../ui";
import { ConfirmButton } from "../ui/confirm-dialog";

type Kind = "QUESTION_IMAGE" | "TEACHER_PHOTO" | "EXAM_COVER";

/** Upload one or many images. Alt text is added per image on its details page (optional at upload). */
export function MediaUpload({ maxKb }: { maxKb: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [report, setReport] = useState<{ uploaded: number; failed: { name: string; reason: string }[] } | null>(null);
  return (
    <ClientForm
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const files = [...((form.elements.namedItem("files") as HTMLInputElement | null)?.files ?? [])];
        const kind = (form.elements.namedItem("kind") as HTMLSelectElement).value as Kind;
        if (!files.length) return;
        setBusy(true);
        setReport(null);
        try {
          const r = await uploadImageFiles(files.map((f) => ({ name: f.name, blob: f })), { kind }, (n, total) => setProgress(`Uploading ${n} of ${total}…`));
          setReport({ uploaded: Object.keys(r.uploaded).length, failed: r.failed });
          form.reset();
          router.refresh();
        } finally {
          setBusy(false);
          setProgress(null);
        }
      }}
    >
      <Field id="kind" label="Type">
        <Select id="kind" name="kind" defaultValue="QUESTION_IMAGE">
          <option value="QUESTION_IMAGE">Question/diagram image (private until an attempt starts)</option>
          <option value="TEACHER_PHOTO">Teacher photo (public)</option>
          <option value="EXAM_COVER">Exam cover (public)</option>
        </Select>
      </Field>
      <Field id="files" label={`Images (PNG, JPEG or WebP, up to ${maxKb} KB each, max 4096×4096)`} hint="You can select several files. To import with a CSV, use the images ZIP on the exam's import page.">
        <input id="files" name="files" type="file" multiple accept="image/png,image/jpeg,image/webp" required className="min-h-11 text-sm" aria-describedby="files-hint" />
      </Field>
      <Button type="submit" disabled={busy}>
        {busy ? "Uploading…" : "Upload"}
      </Button>
      {progress && (
        <p className="text-sm text-muted" role="status" aria-live="polite">
          {progress}
        </p>
      )}
      {report && (
        <Alert kind={report.failed.length ? "warn" : "ok"} live>
          {report.uploaded} image{report.uploaded === 1 ? "" : "s"} uploaded (identical images already in the library are reused).
          {report.failed.length > 0 && <> Not uploaded: {report.failed.map((f) => `${f.name} (${f.reason})`).join("; ")}.</>}
        </Alert>
      )}
    </ClientForm>
  );
}

/** Alternative text editor on the image details page. */
export function AltTextEditor({ id, initial }: { id: string; initial: string }) {
  const router = useRouter();
  const [v, setV] = useState(initial);
  const [saved, setSaved] = useState(false);
  const save = useMutation(mediaApi.setAlt, { fallback: "Could not save the alternative text." });
  return (
    <ClientForm
      className="space-y-2"
      onSubmit={async (e) => {
        e.preventDefault();
        if (await save.run(id, v)) {
          setSaved(true);
          router.refresh();
        }
      }}
    >
      <Field id={`alt-${id}`} label="Alternative text" hint="Describe what the image shows, e.g. “Parallelogram ABCD with height BX = 14 cm”. Read aloud by screen readers; required when a question or option is image-only.">
        <Textarea id={`alt-${id}`} rows={3} maxLength={500} value={v} onChange={(e) => { setV(e.target.value); setSaved(false); }} aria-describedby={`alt-${id}-hint`} />
      </Field>
      <div className="flex items-center gap-2">
        <Button type="submit" variant="secondary" disabled={save.busy || v === initial}>
          {save.busy ? "Saving…" : "Save alternative text"}
        </Button>
        {saved && <span role="status" className="text-sm text-ok">Saved.</span>}
      </div>
      {save.error && <Alert kind="danger">{save.error}</Alert>}
    </ClientForm>
  );
}

function deleteSummary(r: DeleteMediaResult): string {
  const parts = [`${r.deleted.length} image${r.deleted.length === 1 ? "" : "s"} deleted.`];
  if (r.skipped.length) parts.push(`Kept (in use): ${r.skipped.map((s) => `${s.name ?? s.id.slice(0, 8)} – ${s.reason}`).join("; ")}.`);
  return parts.join(" ");
}

export interface MediaRow {
  id: string;
  name: string | null;
  kind: Kind;
  width: number;
  height: number;
  byteSize: number;
  hasAlt: boolean;
  usage: { questions: number; teachers: number; examCovers: number };
}

const usageLabel = (u: MediaRow["usage"]) =>
  [u.questions && `${u.questions} question${u.questions === 1 ? "" : "s"}`, u.teachers && "teacher photo", u.examCovers && "exam cover"].filter(Boolean).join(", ") || "Not used";
const inUse = (u: MediaRow["usage"]) => u.questions + u.teachers + u.examCovers > 0;
const kindLabel: Record<Kind, string> = { QUESTION_IMAGE: "Question image", TEACHER_PHOTO: "Teacher photo", EXAM_COVER: "Exam cover" };

/** Library table with selection and bulk delete (unused images only). */
export function MediaLibrary({ rows }: { rows: MediaRow[] }) {
  const router = useRouter();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [result, setResult] = useState<string | null>(null);
  const deletable = rows.filter((r) => !inUse(r.usage));
  const allSelected = deletable.length > 0 && deletable.every((r) => selected.has(r.id));
  const toggle = (id: string) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-surface px-3 py-2">
        <label className="flex min-h-11 items-center gap-2 text-sm font-semibold">
          <input type="checkbox" className="size-5" checked={allSelected} disabled={!deletable.length} onChange={() => setSelected(allSelected ? new Set() : new Set(deletable.map((r) => r.id)))} />
          Select all unused on this page
        </label>
        <span className="text-sm text-muted" aria-live="polite">{selected.size} selected</span>
        <ConfirmButton
          label={`Delete selected (${selected.size})`}
          title={`Delete ${selected.size} image${selected.size === 1 ? "" : "s"}?`}
          confirmLabel="Delete"
          variant="danger"
          size="sm"
          disabled={!selected.size}
          onConfirm={async () => {
            try {
              const r = await mediaApi.remove([...selected]);
              setResult(deleteSummary(r));
              setSelected(new Set());
              router.refresh();
              return null;
            } catch (e) {
              return toApiError(e).problem?.title ?? "Delete failed.";
            }
          }}
        >
          <p>The selected images are removed from the library and from storage. This cannot be undone.</p>
          <p>Images that are still used by a question, a teacher photo or an exam cover are never deleted; they are listed afterwards.</p>
        </ConfirmButton>
      </div>
      {result && <Alert kind="ok" live>{result}</Alert>}
      <div className="overflow-x-auto rounded-2xl border border-border bg-bg">
        <table className="w-full text-sm">
          <caption className="sr-only">Images</caption>
          <thead className="bg-surface text-left text-xs font-semibold uppercase tracking-wide text-muted">
            <tr>
              <th scope="col" className="w-10 px-3 py-2"><span className="sr-only">Select</span></th>
              <th scope="col" className="px-3 py-2">Image</th>
              <th scope="col" className="px-3 py-2">Name and type</th>
              <th scope="col" className="px-3 py-2">Used in</th>
              <th scope="col" className="px-3 py-2">Alt text</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((m) => {
              const used = inUse(m.usage);
              return (
                <tr key={m.id} className="border-t border-border align-middle">
                  <td className="px-3 py-2">
                    <input
                      type="checkbox"
                      className="size-5"
                      checked={selected.has(m.id)}
                      disabled={used}
                      onChange={() => toggle(m.id)}
                      aria-label={used ? `${m.name ?? "Image"} is in use and cannot be deleted` : `Select ${m.name ?? "image"}`}
                      title={used ? "In use: cannot be deleted" : undefined}
                    />
                  </td>
                  <td className="px-3 py-2">
                    {/* Mouse shortcut only: the name link in the next cell is the accessible link (no duplicate tab stop). */}
                    <a href={`/admin/media/${m.id}`} className="block w-20" tabIndex={-1} aria-hidden="true">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={`/api/v1/media/${m.id}`} alt="" loading="lazy" className="h-14 w-20 rounded border border-border bg-white object-contain" />
                    </a>
                  </td>
                  <td className="px-3 py-2">
                    <a href={`/admin/media/${m.id}`} className="font-semibold text-brand underline-offset-4 hover:underline">
                      {m.name ?? "(unnamed)"}
                    </a>
                    <div className="text-xs text-muted">
                      {kindLabel[m.kind]} · {m.width}×{m.height} · {Math.max(1, Math.round(m.byteSize / 1024))} KB
                    </div>
                  </td>
                  <td className="px-3 py-2">{used ? usageLabel(m.usage) : <Badge kind="muted">Not used</Badge>}</td>
                  <td className="px-3 py-2">{m.hasAlt ? <Badge kind="ok">Added</Badge> : <Badge kind="warn">Missing</Badge>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Delete one image from its details page (disabled with the reason when it is in use). */
export function MediaDeleteButton({ id, name, usedReason }: { id: string; name: string | null; usedReason: string | null }) {
  const router = useRouter();
  return (
    <div className="space-y-2">
      <ConfirmButton
        label="Delete image"
        title={`Delete ${name ?? "this image"}?`}
        confirmLabel="Delete"
        variant="danger"
        disabled={Boolean(usedReason)}
        onConfirm={async () => {
          try {
            const r = await mediaApi.remove([id]);
            if (r.skipped.length) return `Not deleted: ${r.skipped[0]!.reason}.`;
            router.replace("/admin/media");
            router.refresh();
            return null;
          } catch (e) {
            return toApiError(e).problem?.title ?? "Delete failed.";
          }
        }}
      >
        <p>The image is removed from the library and from storage. This cannot be undone.</p>
      </ConfirmButton>
      {usedReason && <p className="text-sm text-muted">Cannot be deleted: {usedReason}. Remove it from those first.</p>}
    </div>
  );
}
