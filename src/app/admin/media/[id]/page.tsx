import Link from "next/link";
import { notFound } from "next/navigation";
import { AltTextEditor, MediaDeleteButton } from "@/components/admin/media-upload";
import { Badge, ButtonLink, Card, PageHeader } from "@/components/ui";
import { requireUuid } from "@/server/http/page";
import { getMediaDetail } from "@/server/media/media";

const kindLabel = { QUESTION_IMAGE: "Question image (private until an attempt starts)", TEACHER_PHOTO: "Teacher photo (public)", EXAM_COVER: "Exam cover (public)" } as const;

export default async function MediaDetail({ params }: { params: Promise<{ id: string }> }) {
  const id = requireUuid((await params).id);
  const m = await getMediaDetail(id);
  if (!m) notFound();
  const u = m.usage;
  const usedReason =
    [u.questions && `used by ${u.questions} question${u.questions === 1 ? "" : "s"}`, u.teachers && "a teacher photo", u.examCovers && "an exam cover"].filter(Boolean).join(", ") || null;
  return (
    <>
      <PageHeader title={m.originalName ?? "Image"} subtitle={kindLabel[m.kind]} actions={<ButtonLink variant="secondary" href="/admin/media">Back to media</ButtonLink>} />
      <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
        <section className="min-w-0 space-y-4">
          <Card>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/api/v1/media/${m.id}`} alt={m.altText ?? ""} width={m.width} height={m.height} className="mx-auto max-h-[28rem] w-auto rounded-xl border border-border bg-white object-contain" />
          </Card>
          <Card>
            <AltTextEditor id={m.id} initial={m.altText ?? ""} />
          </Card>
          <Card>
            <h2 className="mb-2 font-bold">Where it is used</h2>
            {!usedReason ? (
              <p className="text-sm text-muted">Not used by any question, teacher or exam. It can be deleted.</p>
            ) : (
              <ul className="space-y-2 text-sm">
                {m.questions.map((q) => (
                  <li key={q.id}>
                    <Link href={`/admin/questions/${q.id}`} className="font-semibold text-brand underline-offset-4 hover:underline">
                      {q.externalId ?? "Question"}
                    </Link>{" "}
                    {q.archived && <Badge kind="muted">Archived</Badge>} <span className="line-clamp-1 text-muted">{q.stem}</span>
                  </li>
                ))}
                {m.teachers.map((t) => (
                  <li key={t.id}>
                    Teacher photo: <Link href="/admin/settings" className="font-semibold text-brand underline-offset-4 hover:underline">{t.name}</Link>
                  </li>
                ))}
                {m.examCovers.map((e) => (
                  <li key={e.id}>
                    Exam cover:{" "}
                    <Link href={`/admin/exams/${e.id}`} className="font-semibold text-brand underline-offset-4 hover:underline">
                      {e.title}
                    </Link>{" "}
                    <Badge kind="muted">{e.status.toLowerCase()}</Badge>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </section>
        <aside className="space-y-4">
          <Card>
            <h2 className="mb-2 font-bold">Details</h2>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
              <dt className="text-muted">Media ID</dt>
              <dd className="break-all font-mono text-xs select-all">{m.id}</dd>
              <dt className="text-muted">Format</dt>
              <dd>{m.contentType.replace("image/", "").toUpperCase()}</dd>
              <dt className="text-muted">Size</dt>
              <dd>
                {m.width}×{m.height} px · {Math.max(1, Math.round(m.byteSize / 1024))} KB
              </dd>
              <dt className="text-muted">Uploaded</dt>
              <dd>{m.createdAt.toLocaleString("en-GB", { timeZone: "Asia/Colombo", dateStyle: "medium", timeStyle: "short" })}</dd>
            </dl>
            <p className="mt-3 text-xs text-muted">Copy the media ID into a CSV image column or the question editor.</p>
          </Card>
          <Card>
            <h2 className="mb-2 font-bold">Delete</h2>
            <MediaDeleteButton id={m.id} name={m.originalName} usedReason={usedReason} />
          </Card>
        </aside>
      </div>
    </>
  );
}
