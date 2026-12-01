import Link from "next/link";
import { QuestionBankTable } from "@/components/admin/question-bank";
import { Button, ButtonLink, EmptyState, Input, PageHeader, Pager } from "@/components/ui";
import { listQuestions } from "@/server/authoring/questions";

const PAGE_SIZE = 25;

export default async function QuestionBank({ searchParams }: { searchParams: Promise<{ q?: string; view?: string; page?: string }> }) {
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page) || 1);
  const archivedView = sp.view === "archived";
  const q = sp.q?.slice(0, 100) || undefined;
  const r = await listQuestions({ search: q, archived: archivedView, page, pageSize: PAGE_SIZE });
  const pages = Math.max(1, Math.ceil(r.total / PAGE_SIZE));
  const href = (p: number, view = archivedView) => `/admin/questions?${new URLSearchParams({ ...(q ? { q } : {}), ...(view ? { view: "archived" } : {}), page: String(p) })}`;
  const tab = (active: boolean) => `min-h-11 rounded-xl px-3 py-2 text-sm font-semibold ${active ? "bg-brand-soft text-brand" : "text-muted hover:bg-surface"}`;
  return (
    <>
      <PageHeader title="Question bank" subtitle="Editing a question creates a new version. Published exams keep the version they were published with." actions={<ButtonLink href="/admin/questions/new">New question</ButtonLink>} />
      <nav aria-label="Question bank views" className="mb-3 flex gap-1">
        <Link href={href(1, false)} className={tab(!archivedView)} aria-current={!archivedView ? "page" : undefined}>
          Active
        </Link>
        <Link href={href(1, true)} className={tab(archivedView)} aria-current={archivedView ? "page" : undefined}>
          Archived
        </Link>
      </nav>
      <form className="mb-4 flex gap-2" role="search">
        {archivedView && <input type="hidden" name="view" value="archived" />}
        <Input id="q" name="q" defaultValue={q} placeholder="Search text or external ID" aria-label="Search questions" />
        <Button type="submit" variant="secondary">Search</Button>
      </form>
      {r.items.length === 0 ? (
        <EmptyState>{archivedView ? "No archived questions." : "No questions found."}</EmptyState>
      ) : (
        <QuestionBankTable
          archivedView={archivedView}
          rows={r.items.map((x) => ({ id: x.id, stem: x.stem, externalId: x.externalId, marks: x.marks, topic: x.topic, versionNo: x.versionNo, usedInPublished: x.usedInPublished }))}
        />
      )}
      <Pager page={page} pages={pages} hrefFor={(p) => href(p)} label={`Page ${page} of ${pages} · ${r.total} questions`} />
    </>
  );
}
