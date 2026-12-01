import { idParams, withRoute } from "@/server/http/route";
import { deleteDraftExam, examSettingsSchema, updateExam } from "@/server/authoring/exams";
export const runtime = "nodejs";
export const PUT = withRoute({ auth: "admin", body: examSettingsSchema, params: idParams }, async ({ actor, body, params, requestId }) => {
  await updateExam(actor, params.id, body, requestId);
  return { ok: true };
});
/** Delete a never-published draft without attempts (otherwise 409: archive instead). */
export const DELETE = withRoute({ auth: "admin", params: idParams }, async ({ actor, params, requestId }) => {
  await deleteDraftExam(actor, params.id, requestId);
  return { ok: true };
});
