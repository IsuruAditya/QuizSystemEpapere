"use client";
import { useId, useRef, useState, type ReactNode } from "react";
import { Alert, Button, Field, Input } from "./index";

type Variant = "primary" | "secondary" | "ghost" | "danger" | "soft";

/**
 * Button that opens a native <dialog> confirmation (focus trapped and restored by the browser; Esc
 * cancels). Used for destructive and sensitive admin actions instead of window.confirm, so the
 * consequence can be explained and, when required, the admin's password re-confirmed in place.
 *
 * `onConfirm` returns null on success (the dialog closes) or an error message to show in the dialog.
 */
export function ConfirmButton({
  label,
  title,
  children,
  confirmLabel,
  onConfirm,
  requirePassword = false,
  variant = "secondary",
  confirmVariant = "danger",
  size = "md",
  disabled = false,
  className,
}: {
  label: ReactNode;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  onConfirm: (adminPassword: string) => Promise<string | null>;
  requirePassword?: boolean;
  variant?: Variant;
  confirmVariant?: Variant;
  size?: "sm" | "md" | "lg";
  disabled?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const close = () => {
    ref.current?.close();
    setPassword("");
    setError(null);
  };
  return (
    <>
      <Button
        variant={variant}
        size={size}
        disabled={disabled}
        className={className}
        onClick={() => {
          setError(null);
          ref.current?.showModal();
        }}
      >
        {label}
      </Button>
      <dialog
        ref={ref}
        aria-labelledby={`${id}-title`}
        className="m-auto w-[min(32rem,92vw)] rounded-3xl border border-border bg-bg p-0 text-fg"
        onClose={() => {
          setPassword("");
          setError(null);
        }}
      >
        <form
          method="dialog"
          className="space-y-4 p-5"
          onSubmit={async (e) => {
            e.preventDefault();
            if (requirePassword && !password) return setError("Enter your password to confirm.");
            setBusy(true);
            setError(null);
            try {
              const problem = await onConfirm(password);
              if (problem) setError(problem);
              else close();
            } finally {
              setBusy(false);
            }
          }}
        >
          <h2 id={`${id}-title`} className="text-lg font-bold">
            {title}
          </h2>
          <div className="space-y-2 text-sm">{children}</div>
          {requirePassword && (
            <Field id={`${id}-pw`} label="Your password (to confirm)">
              <Input id={`${id}-pw`} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </Field>
          )}
          {error && <Alert kind="danger">{error}</Alert>}
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="ghost" onClick={close} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" variant={confirmVariant} disabled={busy}>
              {busy ? "Working…" : confirmLabel}
            </Button>
          </div>
        </form>
      </dialog>
    </>
  );
}
