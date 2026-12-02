"use client";
import { useSyncExternalStore } from "react";
import { t, type Lang } from "@/lib/i18n/dictionaries";

const noop = () => () => {};
/** Language cookie read in the browser; null during server rendering (then both languages are shown). */
function useCookieLang(): Lang | null {
  return useSyncExternalStore(
    noop,
    () => (/(?:^|;\s*)ep_lang=en(?:;|$)/.test(document.cookie) ? "en" : "si"),
    () => null,
  );
}

/** Generic error boundary: no internal details are shown. */
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const lang = useCookieLang();
  const si = t("si");
  const en = t("en");
  return (
    <main id="main" className="mx-auto max-w-md px-4 py-16 text-center">
      {lang ? (
        <h1 className="text-2xl font-bold" lang={lang}>
          {t(lang)("errorTitle")}
        </h1>
      ) : (
        <>
          <h1 className="text-2xl font-bold" lang="si">
            {si("errorTitle")}
          </h1>
          <p className="mt-1 text-lg" lang="en">
            {en("errorTitle")}
          </p>
        </>
      )}
      {error.digest && <p className="mt-2 font-mono text-xs text-muted">Ref: {error.digest}</p>}
      <button type="button" onClick={reset} className="mt-6 min-h-11 rounded-lg bg-brand px-4 font-semibold text-brand-fg">
        {lang ? t(lang)("retry") : `${si("retry")} / ${en("retry")}`}
      </button>
    </main>
  );
}
