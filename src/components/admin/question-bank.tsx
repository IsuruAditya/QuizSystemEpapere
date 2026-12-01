"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { questionsApi } from "@/lib/api/admin";
import { toApiError } from "@/lib/api-client";
import { Alert } from "../ui";
import { ConfirmButton } from "../ui/confirm-dialog";

export interface BankRow {
  id: string;
  stem: string;
  externalId: string | null;
  marks: number;
  topic: string | null;
  versionNo: number;
  usedInPublished: number;
}

const archiveText = (archived: boolean) =>
  archived ? (
    <>
      <p>Archived questions are hidden from the question bank and from “Add from question bank”. Nothing is deleted.</p>
      <p>Published exams keep their frozen copy, and draft exams that already contain these questions keep them.</p>
    </>
  ) : (
    <p>The questions return to the question bank and can be added to exams again.</p>
  );

/** Question bank table with selection and bulk archive (Active view) or restore (Archived view). */
export function QuestionBankTable({ rows, archivedView }: { rows: BankRow[]; archivedView: boolean }) {
  const router = useRouter();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [done, setDone] = useState<string | null>(null);
  const all = rows.length > 0 && rows.every((r) => selected.has(r.id));
  const toggle = (id: string) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const verb = archivedView ? "Restore" : "Archive";
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-surface px-3 py-2">
        <label className="flex min-h-11 items-center gap-2 text-sm font-semibold">
          <input type="checkbox" className="size-5" checked={all} disabled={!rows.length} onChange={() => setSelected(all ? new Set() : new Set(rows.map((r) => r.id)))} />
          Select all on this page
        </label>
        <span className="text-sm text-muted" aria-live="polite">{selected.size} selected</span>
        <ConfirmButton
          label={`${verb} selected (${selected.size})`}
          title={`${verb} ${selected.size} question${selected.size === 1 ? "" : "s"}?`}
          confirmLabel={verb}
          confirmVariant={archivedView ? "primary" : "danger"}
          size="sm"
          disabled={!selected.size}
          onConfirm={async () => {
            try {
              const r = await questionsApi.setArchived([...selected], !archivedView);
              setDone(`${r.changed} question${r.changed === 1 ? "" : "s"} ${archivedView ? "restored" : "archived"}.`);
              setSelected(new Set());
              router.refresh();
              return null;
            } catch (e) {
              return toApiError(e).problem?.title ?? `${verb} failed.`;
            }
          }}
        >
          {archiveText(!archivedView)}
        </ConfirmButton>
      </div>
      {done && <Alert kind="ok" live>{done}</Alert>}
      <div className="overflow-x-auto rounded-2xl border border-border bg-bg">
        <table className="w-full text-sm">
          <caption className="sr-only">{archivedView ? "Archived questions" : "Questions"}</caption>
          <thead className="bg-surface text-left text-xs font-semibold uppercase tracking-wide text-muted">
            <tr>
              <th scope="col" className="w-10 px-3 py-2"><span className="sr-only">Select</span></th>
              <th scope="col" className="px-3 py-2">Question</th>
              <th scope="col" className="px-3 py-2">External ID</th>
              <th scope="col" className="px-3 py-2">Marks</th>
              <th scope="col" className="px-3 py-2">Topic</th>
              <th scope="col" className="px-3 py-2">Version</th>
              <th scope="col" className="px-3 py-2">In published exams</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((q) => (
              <tr key={q.id} className="border-t border-border">
                <td className="px-3 py-2">
                  <input type="checkbox" className="size-5" checked={selected.has(q.id)} onChange={() => toggle(q.id)} aria-label={`Select question ${q.externalId ?? q.stem.slice(0, 40)}`} />
                </td>
                <td className="max-w-md px-3 py-2">
                  <Link className="line-clamp-2 font-semibold text-brand underline-offset-4 hover:underline" href={`/admin/questions/${q.id}`}>
                    {q.stem || "(image question)"}
                  </Link>
                </td>
                <td className="px-3 py-2">{q.externalId ?? "—"}</td>
                <td className="px-3 py-2">{q.marks}</td>
                <td className="px-3 py-2">{q.topic ?? "—"}</td>
                <td className="px-3 py-2">v{q.versionNo}</td>
                <td className="px-3 py-2">{q.usedInPublished}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Archive or restore one question from its edit page. */
export function ArchiveQuestionButton({ questionId, archived }: { questionId: string; archived: boolean }) {
  const router = useRouter();
  const verb = archived ? "Restore" : "Archive";
  return (
    <ConfirmButton
      label={`${verb} question`}
      title={`${verb} this question?`}
      confirmLabel={verb}
      confirmVariant={archived ? "primary" : "danger"}
      onConfirm={async () => {
        try {
          await questionsApi.setArchived([questionId], !archived);
          router.refresh();
          return null;
        } catch (e) {
          return toApiError(e).problem?.title ?? `${verb} failed.`;
        }
      }}
    >
      {archiveText(!archived)}
    </ConfirmButton>
  );
}
