"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { studentBulkApi, type BulkStudentResult, type StudentBulkCommand, type StudentFilterBody } from "@/lib/api/admin";
import { toApiError } from "@/lib/api-client";
import { downloadCredentialsCsv } from "@/lib/credentials-csv";
import { Alert, Badge, Button, Select } from "../ui";
import { ConfirmButton } from "../ui/confirm-dialog";

export interface StudentRow {
  userId: string;
  epId: string;
  fullName: string;
  displayName: string;
  gradeLevel: number;
  whatsapp: string | null;
  disabled: boolean;
  removed: boolean;
  mustChangePassword: boolean;
}

type Action = StudentBulkCommand["action"];
const ACTIONS: { value: Action; label: string }[] = [
  { value: "promote", label: "Promote to the next grade" },
  { value: "set-grade", label: "Move to grade…" },
  { value: "disable", label: "Disable accounts" },
  { value: "enable", label: "Enable accounts" },
  { value: "reset-password", label: "Reset passwords" },
];

const explain: Record<Action, string> = {
  promote: "Each student moves up one grade (for example 9 → 10). Students already in the highest grade are skipped. They see the exams of their new grade immediately.",
  "set-grade": "The students move to the chosen grade and see that grade's exams immediately.",
  disable: "The students are signed out at once and cannot sign in or start exams. An exam already in progress ends at its deadline with the answers already saved.",
  enable: "The students can sign in again.",
  "reset-password": "Each student gets a new temporary password and is signed out everywhere; they must choose a new password at their next sign-in. Download the credentials file at the end: the passwords are shown only once.",
};

/** Students list with selection and bulk actions (selected rows, or every student matching the filter). */
export function StudentsTable({ rows, total, filter, grades }: { rows: StudentRow[]; total: number; filter: StudentFilterBody; grades: { id: string; label: string }[] }) {
  const router = useRouter();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [allMatching, setAllMatching] = useState(false);
  const [action, setAction] = useState<Action>("promote");
  const [gradeId, setGradeId] = useState(grades[0]?.id ?? "");
  const [result, setResult] = useState<BulkStudentResult | null>(null);
  const selectable = rows.filter((r) => !r.removed);
  const pageAll = selectable.length > 0 && selectable.every((r) => selected.has(r.userId));
  const count = allMatching ? total : selected.size;
  const toggle = (id: string) => {
    setAllMatching(false);
    setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  };
  const label = ACTIONS.find((a) => a.value === action)!.label;
  const target = allMatching ? { filter } : { ids: [...selected] };

  return (
    <div className="space-y-3">
      <div className="space-y-2 rounded-2xl border border-border bg-surface px-3 py-2">
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex min-h-11 items-center gap-2 text-sm font-semibold">
            <input
              type="checkbox"
              className="size-5"
              checked={pageAll}
              disabled={!selectable.length}
              onChange={() => {
                setAllMatching(false);
                setSelected(pageAll ? new Set() : new Set(selectable.map((r) => r.userId)));
              }}
            />
            Select all on this page
          </label>
          <span className="text-sm text-muted" aria-live="polite">
            {count} selected
          </span>
          <label htmlFor="bulk-action" className="sr-only">
            Bulk action
          </label>
          <Select id="bulk-action" value={action} onChange={(e) => setAction(e.target.value as Action)} className="min-h-11 w-auto">
            {ACTIONS.map((a) => (
              <option key={a.value} value={a.value}>
                {a.label}
              </option>
            ))}
          </Select>
          {action === "set-grade" && (
            <>
              <label htmlFor="bulk-grade" className="sr-only">
                Target grade
              </label>
              <Select id="bulk-grade" value={gradeId} onChange={(e) => setGradeId(e.target.value)} className="min-h-11 w-auto">
                {grades.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.label}
                  </option>
                ))}
              </Select>
            </>
          )}
          <ConfirmButton
            label="Apply"
            title={`${label}: ${count} student${count === 1 ? "" : "s"}?`}
            confirmLabel={label.replace("…", "")}
            confirmVariant={action === "disable" || action === "reset-password" ? "danger" : "primary"}
            variant="primary"
            size="sm"
            requirePassword={action === "reset-password"}
            disabled={count === 0}
            onConfirm={async (adminPassword) => {
              const command: StudentBulkCommand =
                action === "set-grade" ? { action, gradeId } : action === "reset-password" ? { action, adminPassword } : { action };
              try {
                const r = await studentBulkApi.run(target, command);
                setResult(r);
                setSelected(new Set());
                setAllMatching(false);
                router.refresh();
                return null;
              } catch (e) {
                return toApiError(e).problem?.title ?? "The action failed. Nothing was changed.";
              }
            }}
          >
            <p>{explain[action]}</p>
            {allMatching && <p className="font-semibold">This applies to all {total} students matching the current filter, not only this page.</p>}
            <p className="text-muted">Removed students are always skipped. Every change is recorded in each student’s history.</p>
          </ConfirmButton>
        </div>
        {pageAll && !allMatching && total > selectable.length && (
          <p className="text-sm">
            All {selectable.length} on this page are selected.{" "}
            <Button variant="ghost" size="sm" onClick={() => setAllMatching(true)}>
              Select all {total} students matching this filter
            </Button>
          </p>
        )}
        {allMatching && (
          <p className="text-sm">
            All {total} students matching this filter are selected.{" "}
            <Button variant="ghost" size="sm" onClick={() => { setAllMatching(false); setSelected(new Set()); }}>
              Clear selection
            </Button>
          </p>
        )}
      </div>

      {result && (
        <Alert kind={result.skipped.length ? "warn" : "ok"} live title={`${result.affected} student${result.affected === 1 ? "" : "s"} updated`}>
          {result.skipped.length > 0 && (
            <details className="mt-1">
              <summary className="cursor-pointer">{result.skipped.length} skipped</summary>
              <ul className="mt-1 list-disc pl-5">
                {result.skipped.slice(0, 50).map((s) => (
                  <li key={s.epId}>
                    {s.epId}: {s.reason}
                  </li>
                ))}
                {result.skipped.length > 50 && <li>…and {result.skipped.length - 50} more</li>}
              </ul>
            </details>
          )}
          {result.credentials.length > 0 && (
            <div className="mt-2">
              <p>Download the temporary passwords now; they are not shown again.</p>
              <Button
                className="mt-2"
                onClick={() => downloadCredentialsCsv("reset-student-credentials.csv", ["ep_id", "temporary_password"], result.credentials.map((c) => [c.epId, c.temporaryPassword] as const))}
              >
                Download credentials CSV
              </Button>
            </div>
          )}
        </Alert>
      )}

      <div className="overflow-x-auto rounded-2xl border border-border bg-bg">
        <table className="w-full text-sm">
          <caption className="sr-only">Students</caption>
          <thead className="bg-surface text-left text-xs font-semibold uppercase tracking-wide text-muted">
            <tr>
              <th scope="col" className="w-10 px-3 py-2"><span className="sr-only">Select</span></th>
              <th scope="col" className="px-3 py-2">EP ID</th>
              <th scope="col" className="px-3 py-2">Name</th>
              <th scope="col" className="px-3 py-2">Grade</th>
              <th scope="col" className="px-3 py-2">WhatsApp</th>
              <th scope="col" className="px-3 py-2">Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((s) => (
              <tr key={s.userId} className="border-t border-border">
                <td className="px-3 py-2">
                  <input
                    type="checkbox"
                    className="size-5"
                    checked={allMatching ? !s.removed : selected.has(s.userId)}
                    disabled={s.removed}
                    onChange={() => toggle(s.userId)}
                    aria-label={s.removed ? `${s.epId} was removed` : `Select ${s.epId}`}
                  />
                </td>
                <td className="px-3 py-2">
                  <Link className="font-mono font-semibold text-brand underline-offset-4 hover:underline" href={`/admin/students/${s.userId}`}>
                    {s.epId}
                  </Link>
                </td>
                <td className="px-3 py-2">
                  {s.fullName} <span className="text-xs text-muted">({s.displayName})</span>
                </td>
                <td className="px-3 py-2">{s.gradeLevel}</td>
                <td className="px-3 py-2 font-mono text-xs">{s.whatsapp ?? "—"}</td>
                <td className="px-3 py-2">
                  {s.removed ? <Badge kind="muted">Removed</Badge> : s.disabled ? <Badge kind="danger">Disabled</Badge> : <Badge kind="ok">Enabled</Badge>}
                  {s.mustChangePassword && !s.disabled && <span className="ml-1 text-xs text-muted">temp password</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
