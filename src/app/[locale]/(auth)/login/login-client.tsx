"use client";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect } from "react";
import { AuthSessionGate } from "@/components/auth/auth-gate";
import { internalRedirectPath } from "@/lib/internal-redirect";
function SignedInRedirect({ nextPath }: { nextPath: string | null }) {
  const router = useRouter();
  const t = useTranslations("login");

  useEffect(() => {
    // Prefer ?next= when the caller (e.g. /install/android) explicitly asked
    // to return here; otherwise the standard "/" route handles startup.
    router.replace((internalRedirectPath(nextPath) ?? "/") as never);
  }, [router, nextPath]);

  return (
    <main className="auth-shell">
      <section className="auth-card">
        <p className="quiet">{t("signedInRedirect")}</p>
      </section>
    </main>
  );
}
export function LoginClient({ nextPath }: { nextPath?: string | null }) {
  return <AuthSessionGate>{({ user }) => <SignedInRedirect nextPath={nextPath ?? null} />}</AuthSessionGate>;
}
