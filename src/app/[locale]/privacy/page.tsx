import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { getAlbarqueAppOrigin } from "@/lib/host-routing";
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("route.privacy.meta");
  return {
    title: t("title"),
    description: t("description")
  };
}
export default async function PrivacyPolicyPage() {
  const t = await getTranslations("route.privacy");
  const signInUrl = new URL("/login", getAlbarqueAppOrigin()).toString();
  const year = new Date().getFullYear();
  return (
    <main className="landing-shell landing-legal">
      <header className="landing-nav">
        <Link className="landing-brand" href={"/" as never} aria-label={t("aria.home")}>
          <Image className="landing-brand-mark" src="/brand/albarque-icon-192.png" alt="" width={35} height={35} priority />
          <span className="landing-brand-name">Albarque</span>
        </Link>
        <a className="secondary-button landing-signin" href={signInUrl}>
          {t("signIn")}
        </a>
      </header>

      <article className="landing-legal-content">
        <p className="eyebrow">{t("brandEyebrow")}</p>
        <h1>{t("title")}</h1>
        <p className="landing-legal-effective">{t("effective")}</p>

        <section>
          <h2>{t("sections.intro.heading")}</h2>
          <p>{t("sections.intro.body")}</p>
        </section>

        <section>
          <h2>{t("sections.processing.heading")}</h2>
          <p>{t("sections.processing.intro")}</p>
          <ul>
            <li>{t("sections.processing.items.account")}</li>
            <li>{t("sections.processing.items.gmail")}</li>
            <li>{t("sections.processing.items.calendar")}</li>
          </ul>
        </section>

        <section>
          <h2>{t("sections.use.heading")}</h2>
          <p>{t("sections.use.body")}</p>
        </section>

        <section>
          <h2>{t("sections.storage.heading")}</h2>
          <p>{t("sections.storage.body")}</p>
        </section>

        <section>
          <h2>{t("sections.choices.heading")}</h2>
          <p>{t("sections.choices.body")}</p>
        </section>

        <section>
          <h2>{t("sections.google.heading")}</h2>
          <p>{t.rich("sections.google.body", {
            link: (chunks) => (
              <a href="https://developers.google.com/terms/api-services-user-data-policy" rel="noreferrer">{chunks}</a>
            )
          })}</p>
        </section>

        <section>
          <h2>{t("sections.contact.heading")}</h2>
          <p>{t.rich("sections.contact.body", {
            link: (chunks) => (
              <a href="mailto:privacy@albarque.com">{chunks}</a>
            )
          })}</p>
        </section>
      </article>

      <footer className="landing-footer">
        <span>{t("footer.copyright", { year })}</span>
        <nav className="landing-footer-links" aria-label={t("aria.footerLinks")}>
          <Link href={"/" as never}>{t("footer.home")}</Link>
          <Link href={"/terms" as never}>{t("footer.terms")}</Link>
          <Link href={"/security" as never}>Security</Link>
          <a href={signInUrl}>{t("footer.signIn")}</a>
        </nav>
      </footer>
    </main>
  );
}
