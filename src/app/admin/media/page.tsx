import { MediaLibrary, MediaUpload } from "@/components/admin/media-upload";
import { Button, Card, EmptyState, Input, PageHeader, Pager, Select } from "@/components/ui";
import { env } from "@/server/env";
import { listMedia, type MediaKind } from "@/server/media/media";

type SP = { q?: string; kind?: string; usage?: string; page?: string };
const KINDS: MediaKind[] = ["QUESTION_IMAGE", "TEACHER_PHOTO", "EXAM_COVER"];
const PAGE_SIZE = 30;

export default async function MediaPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page) || 1);
  const kind = KINDS.find((k) => k === sp.kind);
  const usage = sp.usage === "used" || sp.usage === "unused" ? sp.usage : undefined;
  const q = sp.q?.trim().slice(0, 100) || undefined;
  const r = await listMedia({ kind, search: q, usage, page, pageSize: PAGE_SIZE });
  const pages = Math.max(1, Math.ceil(r.total / PAGE_SIZE));
  const qs = (p: number) => `/admin/media?${new URLSearchParams({ ...(q ? { q } : {}), ...(kind ? { kind } : {}), ...(usage ? { usage } : {}), page: String(p) })}`;
  return (
    <>
      <PageHeader title="Media" subtitle="Images used by questions, teacher photos and exam covers. Open an image to add alternative text or see where it is used." />
      <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
        <section className="min-w-0 space-y-3">
          <form className="grid gap-2 sm:grid-cols-4" role="search">
            <Input id="q" name="q" defaultValue={q} placeholder="File name or alt text" aria-label="Search images" />
            <Select id="kind" name="kind" defaultValue={kind ?? ""} aria-label="Type">
              <option value="">All types</option>
              <option value="QUESTION_IMAGE">Question images</option>
              <option value="TEACHER_PHOTO">Teacher photos</option>
              <option value="EXAM_COVER">Exam covers</option>
            </Select>
            <Select id="usage" name="usage" defaultValue={usage ?? ""} aria-label="Usage">
              <option value="">Used and unused</option>
              <option value="used">In use</option>
              <option value="unused">Not used</option>
            </Select>
            <Button type="submit" variant="secondary">Filter</Button>
          </form>
          {r.items.length === 0 ? (
            <EmptyState>{q || kind || usage ? "No images match these filters." : "No images uploaded yet."}</EmptyState>
          ) : (
            <MediaLibrary
              rows={r.items.map((m) => ({ id: m.id, name: m.originalName, kind: m.kind, width: m.width, height: m.height, byteSize: m.byteSize, hasAlt: Boolean(m.altText), usage: m.usage }))}
            />
          )}
          <Pager page={page} pages={pages} hrefFor={qs} label={`Page ${page} of ${pages} · ${r.total} images`} />
        </section>
        <Card>
          <h2 className="mb-3 font-bold">Upload images</h2>
          <MediaUpload maxKb={Math.round(env().MEDIA_MAX_BYTES / 1024)} />
        </Card>
      </div>
    </>
  );
}
