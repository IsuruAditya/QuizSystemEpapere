import { idParams, withRoute } from "@/server/http/route";
import { adminCommand, runAdminCommand } from "@/server/users/admins";
export const runtime = "nodejs";
/** disable | enable | reset-password for another administrator (password re-confirmation). */
export const POST = withRoute({ auth: "admin", body: adminCommand, params: idParams }, async ({ actor, body, params, requestId }) => runAdminCommand(actor, params.id, body, requestId));
