import Link from "next/link";
import { AdminRowActions, CreateAdminForm } from "@/components/admin/admin-accounts";
import { Badge, Card, PageHeader } from "@/components/ui";
import { requirePage } from "@/server/http/page";
import { listAdmins } from "@/server/users/admins";

const when = (d: Date | null) => (d ? d.toLocaleString("en-GB", { timeZone: "Asia/Colombo", dateStyle: "medium", timeStyle: "short" }) : "Never");

export default async function Admins() {
  const actor = await requirePage("ADMIN", "/admin/admins");
  const admins = await listAdmins();
  return (
    <>
      <PageHeader title="Administrators" subtitle="People who can manage exams, questions, students and results. Every change here asks for your password and is recorded in the audit log." />
      <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
        <section className="min-w-0">
          <div className="overflow-x-auto rounded-2xl border border-border bg-bg">
            <table className="w-full text-sm">
              <caption className="sr-only">Administrators</caption>
              <thead className="bg-surface text-left text-xs font-semibold uppercase tracking-wide text-muted">
                <tr>
                  <th scope="col" className="px-3 py-2">Administrator</th>
                  <th scope="col" className="px-3 py-2">Status</th>
                  <th scope="col" className="px-3 py-2">Last sign-in</th>
                  <th scope="col" className="px-3 py-2">Actions</th>
                </tr>
              </thead>
              <tbody>
                {admins.map((a) => {
                  const self = a.id === actor.userId;
                  return (
                    <tr key={a.id} className="border-t border-border align-top">
                      <td className="px-3 py-2">
                        <div className="font-semibold">
                          {a.name} {self && <Badge kind="info">You</Badge>}
                        </div>
                        <div className="font-mono text-xs text-muted">{a.username}</div>
                      </td>
                      <td className="px-3 py-2">
                        {a.disabled ? <Badge kind="danger">Deactivated</Badge> : <Badge kind="ok">Active</Badge>}
                        {a.mustChangePassword && !a.disabled && <div className="mt-1 text-xs text-muted">temporary password</div>}
                      </td>
                      <td className="px-3 py-2 text-xs">{when(a.lastSignInAt)}</td>
                      <td className="px-3 py-2">
                        {self ? (
                          <Link href="/account/password?returnTo=/admin/admins" className="text-sm font-semibold text-brand underline-offset-4 hover:underline">
                            Change my password
                          </Link>
                        ) : (
                          <AdminRowActions userId={a.id} username={a.username ?? a.name} disabled={a.disabled} />
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
        <Card>
          <h2 className="mb-3 font-bold">Add an administrator</h2>
          <CreateAdminForm />
        </Card>
      </div>
    </>
  );
}
