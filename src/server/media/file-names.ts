/**
 * Stored form of an uploaded file name: letters, combining marks, digits, space, . _ - and the
 * zero-width (non-)joiners; max 120 characters. Marks and ZWJ/ZWNJ matter for Sinhala (vowel signs
 * such as ් ි ෝ are combining marks; conjuncts like ත්‍ර use ZWJ), so "ත්‍රිකෝණය.png" is kept intact.
 * Names are only displayed as text and storage keys are generated IDs, so this is not a path.
 * CSV image cells that name a file are cleaned the same way before matching (imports/image-names.ts).
 */
export function cleanFileName(name: string): string {
  return name.normalize("NFC").replace(/[^\p{L}\p{M}\p{N} ._\u200C\u200D-]/gu, "").slice(0, 120);
}
