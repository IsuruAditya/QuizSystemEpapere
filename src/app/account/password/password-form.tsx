"use client";
import { ClientForm } from "@/components/ui/client-form";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert, Button, Field, Input } from "@/components/ui";
import { authApi } from "@/lib/api/student";
import { useMutation } from "@/lib/use-mutation";

type Labels = Record<"current" | "next" | "confirm" | "differ" | "save" | "done" | "error" | "tooShort" | "mustDiffer" | "currentWrong", string>;
type Problem = Partial<Record<"currentPassword" | "newPassword" | "confirm", string>>;

/**
 * Change own password. Every message comes from the dictionary (server messages are English and are
 * never shown): rules are checked here first, and the only server field error left to map is a wrong
 * current password.
 */
export function PasswordForm({ next, labels }: { next: string; labels: Labels }) {
  const router = useRouter();
  const m = useMutation(authApi.changePassword, { describe: () => labels.error });
  const [local, setLocal] = useState<Problem>({});
  const [done, setDone] = useState(false);
  const server: Problem = {
    ...(m.fieldErrors.currentPassword ? { currentPassword: labels.currentWrong } : {}),
    ...(m.fieldErrors.newPassword ? { newPassword: labels.tooShort } : {}),
  };
  const err: Problem = { ...server, ...local };
  return (
    <ClientForm
      className="mt-6 space-y-4"
      noValidate
      onSubmit={async (e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        const cur = String(fd.get("currentPassword") ?? "");
        const nw = String(fd.get("newPassword") ?? "");
        const problems: Problem = {};
        if (nw.length < 8) problems.newPassword = labels.tooShort;
        else if (nw === cur) problems.newPassword = labels.mustDiffer;
        if (nw !== fd.get("confirm")) problems.confirm = labels.differ;
        setLocal(problems);
        if (Object.keys(problems).length) return;
        m.reset();
        if (!(await m.run(cur, nw))) return;
        setDone(true);
        router.replace(next);
        router.refresh();
      }}
    >
      {m.error && Object.keys(m.fieldErrors).length === 0 && <Alert kind="danger">{m.error}</Alert>}
      {done && <Alert kind="ok" live>{labels.done}</Alert>}
      <Field id="currentPassword" label={labels.current} error={err.currentPassword}>
        <Input id="currentPassword" type="password" autoComplete="current-password" error={err.currentPassword} required />
      </Field>
      <Field id="newPassword" label={labels.next} error={err.newPassword} hint="8+">
        <Input id="newPassword" type="password" autoComplete="new-password" minLength={8} error={err.newPassword} hint required />
      </Field>
      <Field id="confirm" label={labels.confirm} error={err.confirm}>
        <Input id="confirm" type="password" autoComplete="new-password" error={err.confirm} required />
      </Field>
      <Button type="submit" size="lg" className="w-full" disabled={m.busy}>
        {labels.save}
      </Button>
    </ClientForm>
  );
}
