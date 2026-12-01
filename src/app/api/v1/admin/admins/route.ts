import { withRoute } from "@/server/http/route";
import { adminCreateBody, createAdmin } from "@/server/users/admins";
export const runtime = "nodejs";
/** Create an administrator (returns a one-time temporary password; password re-confirmation). */
export const POST = withRoute({ auth: "admin", body: adminCreateBody }, async ({ actor, body, requestId }) => createAdmin(actor, body, requestId));
