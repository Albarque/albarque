import { ArrowDownRight, ArrowUpRight, BellRing, CalendarClock, EyeOff, Inbox, KeyRound, Link2, MailCheck, MessageCircleQuestion, MonitorSmartphone, Send, ShieldCheck } from "lucide-react";
import localFont from "next/font/local";
import Image from "next/image";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { getAlbarqueAppOrigin } from "@/lib/host-routing";
import { LandingDeskDemo } from "./landing-desk-demo";
import { LandingHeroVisual } from "./landing-hero-visual";
import { LandingLanguageSwitcher } from "./landing-language-switcher";
import { LandingRequestAccessForm } from "./landing-request-access-form";
const DESK_CAPABILITIES = [
  { key: "catchUp", icon: Inbox },
  { key: "organize", icon: Link2 },
  { key: "ask", icon: MessageCircleQuestion },
  { key: "updates", icon: BellRing },
  { key: "calendar", icon: CalendarClock },
  { key: "platforms", icon: MonitorSmartphone }
] as const;
const TRUST_POINTS = [
  { key: "approval", icon: ShieldCheck },
  { key: "readOnly", icon: MailCheck },
  { key: "learning", icon: EyeOff },
  { key: "isolation", icon: KeyRound }
] as const;
const DOCS_URL = "https://docs.albarque.com/en/";
const NAV_LINKS = [
  { key: "howItWorks", href: "#how-it-works" },
  { key: "features", href: "#features" },
  { key: "trust", href: "#trust" },
  { key: "docs", href: DOCS_URL }
] as const;
const OPERATING_CONTRACT = [
  { key: "decide", icon: ShieldCheck },
  { key: "send", icon: Send },
  { key: "context", icon: Link2 }
] as const;
// Display serif for Latin headlines; Japanese and Chinese fall back to the
// locale stacks in globals.css. The Latin subset of Fraunces is bundled in ./fonts so builds
// never fetch it from Google.
const landingDisplay = localFont({
  src: "./fonts/fraunces-latin-variable.woff2",
  weight: "500 600",
  style: "normal",
  display: "swap",
  variable: "--font-landing-serif"
});
export async function LandingPage({ signInOnCurrentHost = false }: { signInOnCurrentHost?: boolean } = {}) {
  const t = await getTranslations("landing");
  const appOrigin = getAlbarqueAppOrigin();
  const appLoginUrl = signInOnCurrentHost ? "/login" : new URL("/login", appOrigin).toString();

  return (
    <main className={"landing-shell landing-home " + landingDisplay.variable}>
      <div className="landing-top">
        <header className="landing-nav">
          <div className="landing-brand">
            <Image className="landing-brand-mark" src="/brand/albarque-icon-192.png" alt="" width={35} height={35} priority />
            <span className="landing-brand-name">Albarque</span>
          </div>
          <nav className="landing-nav-links" aria-label={t("nav.label")}>
            {NAV_LINKS.map(({ key, href }) => <a key={key} href={href}>{t(`nav.links.${key}`)}</a>)}
          </nav>
          <div className="landing-nav-actions">
            <LandingLanguageSwitcher />
            <a className="landing-signin" href={appLoginUrl}>
              {t("nav.signIn")}
              <ArrowDownRight aria-hidden size={15} strokeWidth={2.2} />
            </a>
          </div>
        </header>

        <section className="landing-hero" aria-labelledby="landing-title">
          <div className="landing-hero-copy">
            <p className="landing-kicker">{t("hero.eyebrow")}</p>
            <h1 id="landing-title">{t("hero.title")}</h1>
            <p className="landing-hero-sub">{t("hero.subtitle")}</p>
            <div className="landing-hero-actions">
              <a className="landing-primary-action" href="#request-access">
                {t("hero.request")}
                <ArrowDownRight aria-hidden size={18} strokeWidth={2.2} />
              </a>
            </div>
          </div>
          <LandingHeroVisual />
          <aside className="landing-operating-contract" aria-label={t("contract.label")}>
            {OPERATING_CONTRACT.map(({ key, icon: Icon }) => (
              <div className="landing-contract-item" key={key}>
                <Icon aria-hidden size={17} strokeWidth={1.9} />
                <div>
                  <span className="landing-contract-title">{t(`contract.items.${key}.title`)}</span>
                  <p>{t(`contract.items.${key}.body`)}</p>
                </div>
              </div>
            ))}
          </aside>
        </section>
      </div>

      <section className="landing-section landing-how" id="how-it-works" aria-labelledby="how-title">
        <div className="landing-section-heading">
          <p className="landing-kicker">{t("desk.eyebrow")}</p>
          <h2 id="how-title">{t("desk.title")}</h2>
          <p>{t("desk.body")}</p>
        </div>
        <aside className="landing-identity-seal" aria-label={t("identity.label")}>
          <Image src="/brand/albarque-icon-512.png" alt="" width={112} height={112} />
          <span>{t("identity.label")}</span>
        </aside>
        <LandingDeskDemo />
      </section>

      <section className="landing-section landing-features" id="features" aria-labelledby="capabilities-title">
        <div className="landing-section-heading">
          <p className="landing-kicker">{t("capabilities.eyebrow")}</p>
          <h2 id="capabilities-title">{t("capabilities.title")}</h2>
          <p>{t("capabilities.body")}</p>
        </div>
        <ul className="landing-feature-grid">
          {DESK_CAPABILITIES.map(({ key, icon: Icon }) => (
            <li className="landing-feature-card" key={key} data-feature={key}>
              <span className="landing-feature-icon">
                <Icon aria-hidden size={19} strokeWidth={1.9} />
              </span>
              <h3>{t(`capabilities.items.${key}.title`)}</h3>
              <p>{t(`capabilities.items.${key}.body`)}</p>
              <div className="landing-feature-excerpt">
                <span>{t(`capabilities.items.${key}.label`)}</span>
                <p>{t(`capabilities.items.${key}.outcome`)}</p>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section className="landing-trust" id="trust" aria-labelledby="trust-title">
        <div className="landing-trust-inner">
          <div className="landing-trust-heading">
            <p className="landing-kicker">{t("trust.eyebrow")}</p>
            <h2 id="trust-title">{t("trust.title")}</h2>
            <p>{t("trust.body")}</p>
            <div className="landing-trust-links">
              <Link href="/security">{t("trust.securityLink")}<ArrowUpRight aria-hidden size={14} strokeWidth={2.2} /></Link>
              <Link href="/privacy">{t("footer.privacy")}<ArrowUpRight aria-hidden size={14} strokeWidth={2.2} /></Link>
            </div>
          </div>
          <ul className="landing-trust-list">
            {TRUST_POINTS.map(({ key, icon: Icon }) => (
              <li key={key}>
                <Icon aria-hidden size={18} strokeWidth={1.9} />
                <div>
                  <h3>{t(`trust.items.${key}.title`)}</h3>
                  <p>{t(`trust.items.${key}.body`)}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="landing-request" id="request-access" aria-labelledby="request-title">
        <div>
          <p className="landing-kicker">{t("request.eyebrow")}</p>
          <h2 id="request-title">{t("request.title")}</h2>
          <p>{t("request.body")}</p>
        </div>
        <div className="landing-request-form-wrap">
          <LandingRequestAccessForm id="landing-request-email" />
          <p className="landing-request-note">{t("request.note")}</p>
        </div>
      </section>

      <footer className="landing-footer">
        <span>© {new Date().getFullYear()} Albarque</span>
        <nav className="landing-footer-links" aria-label={t("footer.label")}>
          <a href={DOCS_URL}>{t("nav.links.docs")}</a>
          <a href="mailto:support@albarque.com">{t("footer.support")}</a>
          <Link href="/privacy">{t("footer.privacy")}</Link>
          <Link href="/terms">{t("footer.terms")}</Link>
          <Link href="/security">{t("footer.security")}</Link>
          <a href={appLoginUrl}>{t("nav.signIn")}</a>
        </nav>
        <LandingLanguageSwitcher className="landing-language-footer" />
      </footer>
    </main>
  );
}
