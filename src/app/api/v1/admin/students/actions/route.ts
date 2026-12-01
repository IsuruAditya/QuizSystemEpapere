import { withRoute } from "@/server/http/route";
import { bulkStudentCommand, studentBulkBody } from "@/server/users/students";
export const runtime = "nodejs";
// Bulk password resets hash up to 2,000 passwords (scrypt is deliberately slow).
export const maxDuration = 120;
/** Bulk account action on selected students or on every student matching a filter. */
export const POST = withRoute({ auth: "admin", body: studentBulkBody }, async ({ actor, body, requestId }) => bulkStudentCommand(actor, body, requestId));
