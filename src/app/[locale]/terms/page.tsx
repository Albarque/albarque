import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { getAlbarqueAppOrigin } from "@/lib/host-routing";
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("route.terms.meta");
  return {
    title: t("title"),
    description: t("description")
  };
}
export default async function TermsOfServicePage() {
  const t = await getTranslations("route.terms");
  const signInUrl = new URL("/login", getAlbarqueAppOrigin()).toString();
  const year = new Date().getFullYear();
  return (
    <main className="landing-shell landing-legal">
      <header className="landing-nav">
        <Link className="landing-brand" href={"/" as never} aria-label={t("aria.home")}>
          <Image className="landing-brand-mark" src="/brand/albarque-icon-192.png" alt="" width={35} height={35} priority />
          <span className="landing-brand-name">Albarque</span>
        </Link>
        <a className="secondary-button landing-signin" href={signInUrl}>{t("signIn")}</a>
      </header>

      <article className="landing-legal-content">
        <p className="eyebrow">{t("brandEyebrow")}</p>
        <h1>{t("title")}</h1>
        <p className="landing-legal-effective">{t("effective")}</p>

        <section>
          <h2>{t("sections.provider.heading")}</h2>
          <p>{t("sections.provider.body")}</p>
        </section>

        <section>
          <h2>{t("sections.access.heading")}</h2>
          <p>{t("sections.access.body")}</p>
        </section>

        <section>
          <h2>{t("sections.use.heading")}</h2>
          <p>{t("sections.use.body")}</p>
        </section>

        <section>
          <h2>{t("sections.connected.heading")}</h2>
          <p>{t("sections.connected.body")}</p>
        </section>

        <section>
          <h2>{t("sections.changes.heading")}</h2>
          <p>{t("sections.changes.body")}</p>
        </section>

        <section>
          <h2>{t("sections.disclaimers.heading")}</h2>
          <p>{t("sections.disclaimers.body")}</p>
        </section>

        <section>
          <h2>{t("sections.law.heading")}</h2>
          <p>{t("sections.law.body")}</p>
        </section>

        <section>
          <h2>{t("sections.privacy.heading")}</h2>
          <p>{t.rich("sections.privacy.body", {
            policyLink: (chunks) => <Link href={"/privacy" as never}>{chunks}</Link>
          })}</p>
        </section>

        <section>
          <h2>{t("sections.contact.heading")}</h2>
          <p>{t.rich("sections.contact.body", {
            emailLink: (chunks) => <a href="mailto:support@albarque.com">{chunks}</a>
          })}</p>
        </section>
      </article>

      <footer className="landing-footer">
        <span>{t("footer.copyright", { year })}</span>
        <nav className="landing-footer-links" aria-label={t("aria.footerLinks")}>
          <Link href={"/" as never}>{t("footer.home")}</Link>
          <Link href={"/privacy" as never}>{t("footer.privacy")}</Link>
          <Link href={"/terms" as never}>{t("footer.terms")}</Link>
          <Link href={"/security" as never}>Security</Link>
          <a href={signInUrl}>{t("footer.signIn")}</a>
        </nav>
      </footer>
    </main>
  );
}
