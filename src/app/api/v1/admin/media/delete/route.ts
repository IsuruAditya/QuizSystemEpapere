import { mediaDeleteBody } from "@/server/http/contracts";
import { withRoute } from "@/server/http/route";
import { deleteMedia } from "@/server/media/media";
export const runtime = "nodejs";
/** Delete images; images still in use are skipped and reported with the reason. */
export const POST = withRoute({ auth: "admin", body: mediaDeleteBody }, async ({ actor, body, requestId }) => deleteMedia(actor, body.ids, requestId));
