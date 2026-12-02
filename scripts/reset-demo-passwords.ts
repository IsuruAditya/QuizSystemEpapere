/**
 * Give every seeded DEMO student (scripts/demo-students.ts, all grades) a known password (beta/testing convenience).
 *   1. In .env: SEED_STUDENT_PASSWORD=<at least 8 characters>   (uncommented, file saved)
 *   2. npm run dev:reset-demo-passwords
 *
 * Unlike `dev:credentials` (local databases only), this may run against the shared beta database, so
 * it touches nothing but the three seeded demo accounts: each must be a STUDENT whose profile name is
 * the seed's "Demo Student …". Refuses APP_ENV=production. For each account it sets the password,
 * clears the forced-change flag, signs it out everywhere, clears its failed-sign-in counter and
 * writes an audit event. Prints the database host and account IDs only, never the password.
 * Real students: use Admin → Students → Reset password.
 */
import { DEMO_STUDENT_IDS } from "./demo-students";

const DEMO = DEMO_STUDENT_IDS;

async function main() {
  const appEnv = process.env.APP_ENV ?? "local";
  if (appEnv === "production") throw new Error("Refusing: demo passwords are never set in production.");
  const password = process.env.SEED_STUDENT_PASSWORD ?? "";
  if (!password) throw new Error("Set SEED_STUDENT_PASSWORD in .env (uncomment the line and save the file).");

  const { db } = await import("@/server/db");
  const { hashPassword, validateNewPassword } = await import("@/server/auth/passwords");
  const { audit } = await import("@/server/platform/audit");
  const { reset } = await import("@/server/platform/rate-limit");
  const { normalizeUsername } = await import("@/server/auth/login");

  const problem = validateNewPassword(password);
  if (problem) throw new Error(`SEED_STUDENT_PASSWORD: ${problem}`);

  console.log(`Database host: ${new URL(process.env.DATABASE_URL ?? "postgresql://x").hostname}`);
  const done: string[] = [];
  const skipped: string[] = [];
  for (const ep of DEMO) {
    const username = normalizeUsername(ep);
    const u = await db.user.findUnique({
      where: { username },
      select: { id: true, role: true, profile: { select: { epId: true, fullName: true } } },
    });
    if (!u || u.role !== "STUDENT" || u.profile?.epId !== ep || !u.profile.fullName.startsWith("Demo Student")) {
      skipped.push(ep);
      continue;
    }
    const hash = await hashPassword(password);
    await db.$transaction(async (t) => {
      const updated = await t.account.updateMany({ where: { userId: u.id, providerId: "credential" }, data: { password: hash } });
      if (updated.count !== 1) throw new Error(`${ep}: expected one password login, found ${updated.count}.`);
      await t.user.update({ where: { id: u.id }, data: { mustChangePassword: false } });
      await t.session.deleteMany({ where: { userId: u.id } });
      await audit({ actorId: null, action: "auth.demo_password_set", targetType: "user", targetId: u.id, detail: { epId: ep, via: "scripts/reset-demo-passwords.ts" } }, t);
    });
    await reset(`login:acct:${username}`);
    done.push(ep);
  }
  console.log(done.length ? `Password set for: ${done.join(", ")} (the value of SEED_STUDENT_PASSWORD)` : "No demo students changed.");
  if (skipped.length) console.log(`Skipped (missing or not a seeded demo student): ${skipped.join(", ")}. Run \`npm run db:seed\` first if they do not exist.`);
  await db.$disconnect();
}

main().catch((e) => {
  console.error(`Error: ${(e as Error).message}`);
  process.exit(1);
});

export {};
