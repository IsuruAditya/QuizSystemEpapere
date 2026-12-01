import { z } from "zod";
import { AppError } from "@/server/http/app-error";
import { withRoute } from "@/server/http/route";
import { fileBytes, readForm } from "@/server/http/multipart";
import { env } from "@/server/env";
import { stageImportForActor } from "@/server/imports/imports";
export const runtime = "nodejs";
// Image URLs in the CSV are downloaded during upload/revalidation (ADR-010): worst case about 60 s.
export const maxDuration = 120;

/**
 * Optional `images` field: JSON object { "<file name>": "<media ID>" } for the images the browser
 * uploaded from the images ZIP just before this request (ADR-011). The IDs are only hints: validation
 * still checks that each is an existing question image.
 */
const uploadedImages = z.record(z.string().min(1).max(255), z.string().uuid()).refine((m) => Object.keys(m).length <= 500, "Too many images (max 500).");

function parseUploadedImages(raw: FormDataEntryValue | null): Map<string, string> {
  if (raw === null || raw === "") return new Map();
  if (typeof raw !== "string") throw new AppError("VALIDATION_ERROR", "images must be a JSON object.");
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new AppError("VALIDATION_ERROR", "images must be a JSON object.");
  }
  return new Map(Object.entries(uploadedImages.parse(json)));
}

/** Upload a question CSV into staging for a draft exam (multipart: file, examId, optional images). */
export const POST = withRoute({ auth: "admin", rawBody: true }, async ({ actor, req, requestId }) => {
  const form = await readForm(req, env().IMPORT_MAX_BYTES);
  const examId = z.string().uuid().parse(form.get("examId"));
  const images = parseUploadedImages(form.get("images"));
  return stageImportForActor(actor, await fileBytes(form), examId, requestId, { uploadedImages: images });
});
