import { questionArchiveBody } from "@/server/http/contracts";
import { withRoute } from "@/server/http/route";
import { setQuestionsArchived } from "@/server/authoring/questions";
export const runtime = "nodejs";
/** Archive or restore bank questions (nothing is deleted; published exams are unaffected). */
export const POST = withRoute({ auth: "admin", body: questionArchiveBody }, async ({ actor, body, requestId }) => setQuestionsArchived(actor, body.ids, body.archived, requestId));
