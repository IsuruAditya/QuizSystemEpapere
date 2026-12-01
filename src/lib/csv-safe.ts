/**
 * Spreadsheet formula-injection neutralisation for CSV exports (OWASP CSV injection guidance):
 * cells beginning with = + - @ TAB or CR are prefixed with a single quote. Numbers we generate
 * are passed as numbers and are not altered. Pure: used by server exports and browser downloads.
 */
export function csvSafeCell(v: unknown): string | number {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return Number.isFinite(v) ? v : "";
  const s = v instanceof Date ? v.toISOString() : String(v);
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
}

/** One CSV line: formula-safe cells, quoted when they contain a comma, quote or line break. */
export function csvLine(cells: readonly unknown[]): string {
  return cells
    .map((c) => {
      const s = String(csvSafeCell(c));
      return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    })
    .join(",");
}
