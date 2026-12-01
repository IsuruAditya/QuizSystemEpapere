"use client";
import { csvLine } from "./csv-safe";

/**
 * Downloads one-time credentials as a CSV generated in the browser from the API response; nothing
 * is stored on the server. UTF-8 BOM so Excel opens it correctly; cells are formula-safe.
 */
export function downloadCredentialsCsv(fileName: string, header: readonly [string, string], rows: readonly (readonly [string, string])[]) {
  const csv = "\uFEFF" + [csvLine(header), ...rows.map((r) => csvLine(r))].join("\r\n") + "\r\n";
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(a.href);
}
