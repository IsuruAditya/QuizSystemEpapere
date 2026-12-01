import { BulkRegistration, StudentForm } from "@/components/admin/student-forms";
import { StudentsTable } from "@/components/admin/students-table";
import { Button, Card, EmptyState, Input, PageHeader, Pager, Select } from "@/components/ui";
import { listStudents } from "@/server/users/students";
import { examFormOptions } from "@/server/catalog/form-options";

type SP = { q?: string; gradeId?: string; status?: string; page?: string };

export default async function Students({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page) || 1);
  const status = sp.status === "enabled" || sp.status === "disabled" ? sp.status : undefined;
  const q = sp.q?.trim().slice(0, 60) || undefined;
  const gradeId = sp.gradeId && /^[0-9a-f-]{36}$/i.test(sp.gradeId) ? sp.gradeId : undefined;
  const [r, o] = await Promise.all([listStudents({ search: q, gradeId, status, page, pageSize: 50 }), examFormOptions()]);
  const pages = Math.max(1, Math.ceil(r.total / 50));
  return (
    <>
      <PageHeader title="Students" subtitle="Access rule: an enabled student can take every published exam of their current grade." />
      <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
        <section>
          <form className="mb-3 grid gap-2 sm:grid-cols-4" role="search">
            <Input id="q" name="q" defaultValue={sp.q} placeholder="EP ID or name" aria-label="Search students" />
            <Select id="gradeId" name="gradeId" defaultValue={sp.gradeId ?? ""} aria-label="Grade">
              <option value="">All grades</option>
              {o.grades.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.label}
                </option>
              ))}
            </Select>
            <Select id="status" name="status" defaultValue={status ?? ""} aria-label="Account status">
              <option value="">Any status</option>
              <option value="enabled">Enabled</option>
              <option value="disabled">Disabled</option>
            </Select>
            <Button type="submit" variant="secondary">Filter</Button>
          </form>
          {r.items.length === 0 ? (
            <EmptyState>No students found. Create one or upload a registration CSV.</EmptyState>
          ) : (
            <StudentsTable
              total={r.total}
              filter={{ ...(q ? { q } : {}), ...(gradeId ? { gradeId } : {}), ...(status ? { status } : {}) }}
              grades={o.grades.map((g) => ({ id: g.id, label: g.label }))}
              rows={r.items.map((s) => ({
                userId: s.userId,
                epId: s.epId,
                fullName: s.fullName,
                displayName: s.displayName,
                gradeLevel: s.grade.level,
                whatsapp: s.whatsappE164,
                disabled: s.user.disabled,
                removed: Boolean(s.pseudonymisedAt),
                mustChangePassword: s.user.mustChangePassword,
              }))}
            />
          )}
          <Pager page={page} pages={pages} hrefFor={(p) => `/admin/students?${new URLSearchParams({ ...(sp.q ? { q: sp.q } : {}), ...(sp.gradeId ? { gradeId: sp.gradeId } : {}), ...(status ? { status } : {}), page: String(p) })}`} label={`Page ${page} of ${pages} · ${r.total} students`} />
        </section>
        <aside className="space-y-4">
          <Card>
            <h2 className="mb-3 font-bold">Add a student</h2>
            {o.grades.length ? <StudentForm userId={null} grades={o.grades} initial={{ epId: "", fullName: "", displayName: "", gradeId: o.grades[0]!.id, whatsapp: "", school: "", district: "" }} /> : <p>Add grades in Settings first.</p>}
          </Card>
          <Card>
            <h2 className="mb-3 font-bold">Bulk registration (CSV)</h2>
            <BulkRegistration />
          </Card>
        </aside>
      </div>
    </>
  );
}
