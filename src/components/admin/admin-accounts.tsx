"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { adminsApi, type AdminCommand } from "@/lib/api/admin";
import { toApiError } from "@/lib/api-client";
import { useMutation } from "@/lib/use-mutation";
import { Alert, Button, Field, Input } from "../ui";
import { ClientForm } from "../ui/client-form";
import { ConfirmButton } from "../ui/confirm-dialog";

function OneTimePassword({ username, password }: { username: string; password: string }) {
  return (
    <Alert kind="ok" live title="Temporary password (shown once)">
      <p>
        Username <strong className="font-mono">{username}</strong> · password <strong className="font-mono select-all">{password}</strong>
      </p>
      <p className="text-xs">Give it to the person privately. They must choose a new password at first sign-in.</p>
    </Alert>
  );
}

export function CreateAdminForm() {
  const router = useRouter();
  const [v, setV] = useState({ username: "", name: "", adminPassword: "" });
  const [cred, setCred] = useState<{ username: string; password: string } | null>(null);
  const create = useMutation(adminsApi.create, { fallback: "Could not create the administrator." });
  const err = create.fieldErrors;
  return (
    <ClientForm
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setCred(null);
        const r = await create.run(v);
        if (!r) return;
        setCred({ username: r.username, password: r.temporaryPassword });
        setV({ username: "", name: "", adminPassword: "" });
        router.refresh();
      }}
    >
      <Field id="admin-username" label="Username" error={err.username} hint="4–30 lower-case letters, digits, '.' or '_', starting with a letter (e.g. kasun.perera).">
        <Input id="admin-username" autoComplete="off" value={v.username} onChange={(e) => setV({ ...v, username: e.target.value })} error={err.username} hint required />
      </Field>
      <Field id="admin-name" label="Full name" error={err.name}>
        <Input id="admin-name" autoComplete="off" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} error={err.name} required />
      </Field>
      <Field id="admin-confirm" label="Your password (to confirm)" error={err.adminPassword}>
        <Input id="admin-confirm" type="password" autoComplete="current-password" value={v.adminPassword} onChange={(e) => setV({ ...v, adminPassword: e.target.value })} error={err.adminPassword} required />
      </Field>
      <Button type="submit" disabled={create.busy}>
        {create.busy ? "Creating…" : "Add administrator"}
      </Button>
      {create.error && <Alert kind="danger">{create.error}</Alert>}
      {cred && <OneTimePassword username={cred.username} password={cred.password} />}
    </ClientForm>
  );
}

/** Deactivate / reactivate / reset password for another administrator (password re-confirmation). */
export function AdminRowActions({ userId, username, disabled }: { userId: string; username: string; disabled: boolean }) {
  const router = useRouter();
  const [cred, setCred] = useState<string | null>(null);
  const run = (action: AdminCommand["action"]) => async (adminPassword: string) => {
    try {
      const r = await adminsApi.command(userId, { action, adminPassword });
      if (r.temporaryPassword) setCred(r.temporaryPassword);
      router.refresh();
      return null;
    } catch (e) {
      return toApiError(e).problem?.title ?? "The action failed.";
    }
  };
  return (
    <div className="flex flex-wrap items-start gap-2">
      {disabled ? (
        <ConfirmButton label="Reactivate" title={`Reactivate ${username}?`} confirmLabel="Reactivate" confirmVariant="primary" size="sm" requirePassword onConfirm={run("enable")}>
          <p>{username} can sign in again.</p>
        </ConfirmButton>
      ) : (
        <ConfirmButton label="Deactivate" title={`Deactivate ${username}?`} confirmLabel="Deactivate" size="sm" requirePassword onConfirm={run("disable")}>
          <p>{username} is signed out at once and cannot sign in until reactivated. Their past actions stay in the audit log.</p>
        </ConfirmButton>
      )}
      <ConfirmButton label="Reset password" title={`Reset the password of ${username}?`} confirmLabel="Reset password" size="sm" requirePassword onConfirm={run("reset-password")}>
        <p>A temporary password is shown once; {username} is signed out everywhere and must choose a new password at the next sign-in.</p>
      </ConfirmButton>
      {cred && (
        <div className="w-full">
          <OneTimePassword username={username} password={cred} />
        </div>
      )}
    </div>
  );
}
