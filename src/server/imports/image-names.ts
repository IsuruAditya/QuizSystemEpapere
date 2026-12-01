import "server-only";
import { cleanFileName } from "../media/file-names";
import { cellKey, IMAGE_REF_COLUMNS, looksLikeUrl, type StagedRow } from "./question-csv";

/**
 * Image cells that name a file ("images/parallelogram.png"), as produced by tools that export a CSV
 * plus an images folder. Matching uses the file name only (folders ignored, case-insensitive, cleaned
 * like stored upload names). Priority:
 *   1. images uploaded together with this CSV (the images ZIP on the import page);
 *   2. otherwise a question image in the Media library with exactly that name, only if it is unique.
 * Matched cells become media IDs before validation, so preview, commit and delivery are unchanged.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** "images/Tri.png" → "tri.png". Null for empty cells, media IDs and URLs (handled elsewhere). */
export function imageFileKey(cell: string): string | null {
  const v = cell.trim();
  if (!v || UUID.test(v) || looksLikeUrl(v)) return null;
  const key = cleanFileName(v.split(/[\\/]/).pop() ?? "").trim().toLowerCase();
  return key || null;
}

export interface ImageNameDeps {
  /** Images uploaded with this CSV: file name (any case/folder) → media ID. */
  uploaded: ReadonlyMap<string, string>;
  /** Question images in the Media library whose stored name equals one of `names` (case-insensitive). */
  findByNames(names: string[]): Promise<{ id: string; name: string }[]>;
}

export interface ResolvedImageNames {
  rows: StagedRow[];
  refErrors: Map<string, string>;
  matched: number;
}

export async function resolveImageNames(rows: readonly StagedRow[], deps: ImageNameDeps): Promise<ResolvedImageNames> {
  const refErrors = new Map<string, string>();
  const uploaded = new Map<string, string>();
  for (const [name, id] of deps.uploaded) {
    const k = imageFileKey(name);
    if (k) uploaded.set(k, id);
  }
  const keys = new Set(rows.flatMap((r) => IMAGE_REF_COLUMNS.map((c) => imageFileKey(r[c])).filter((k): k is string => k !== null)));
  if (keys.size === 0) return { rows: [...rows], refErrors, matched: 0 };

  const fromLibrary = new Map<string, string[]>();
  const missing = [...keys].filter((k) => !uploaded.has(k));
  for (const m of missing.length ? await deps.findByNames(missing) : []) {
    const k = m.name.toLowerCase();
    fromLibrary.set(k, [...(fromLibrary.get(k) ?? []), m.id]);
  }
  const decide = (k: string): { id: string } | { error: string } => {
    const z = uploaded.get(k);
    if (z) return { id: z };
    const lib = fromLibrary.get(k) ?? [];
    if (lib.length === 1) return { id: lib[0]! };
    if (lib.length > 1) return { error: `${lib.length} images named "${k}" are in the Media library. Include it in the images ZIP, or use its media ID.` };
    return { error: `no image named "${k}" was uploaded. Add it to the images ZIP (or upload it under Media) and try again.` };
  };
  const decisions = new Map([...keys].map((k) => [k, decide(k)]));

  const out = rows.map((r) => {
    const row = { ...r };
    for (const c of IMAGE_REF_COLUMNS) {
      const k = imageFileKey(row[c]);
      const d = k ? decisions.get(k) : undefined;
      if (!d) continue;
      if ("id" in d) row[c] = d.id;
      else refErrors.set(cellKey(row.rowNumber, c), `Image file could not be matched: ${d.error}`);
    }
    return row;
  });
  return { rows: out, refErrors, matched: [...decisions.values()].filter((d) => "id" in d).length };
}
