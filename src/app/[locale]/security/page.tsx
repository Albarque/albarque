import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { getLocale } from "next-intl/server";
import { getAlbarqueAppOrigin } from "@/lib/host-routing";
export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  const title =
    locale === "ja"
      ? "セキュリティとデータ取り扱い — Albarque"
      : locale === "zh-CN"
        ? "安全与数据处理说明 — Albarque"
        : "Security & Data Handling — Albarque";
  const description =
    locale === "ja"
      ? "Albarqueのデータフロー、委託先、保持期間、および業務アカウント接続時の安全対策について。"
      : locale === "zh-CN"
        ? "了解 Albarque 的数据流向、子处理方、保留与删除机制，以及连接工作邮箱的安全边界。"
        : "Albarque data flow, subprocessors, retention and deletion timelines, and acceptable data classifications.";
  return { title, description };
}
export default async function SecurityPage() {
  const locale = await getLocale();
  const t = (en: string, cn: string, ja: string) =>
    locale === "ja" ? ja : locale === "zh-CN" ? cn : en;
  const signInUrl = new URL("/login", getAlbarqueAppOrigin()).toString();
  const year = new Date().getFullYear();

  return (
    <main className="landing-shell landing-legal">
      <header className="landing-nav">
        <Link className="landing-brand" href={"/" as never} aria-label="Albarque">
          <Image className="landing-brand-mark" src="/brand/albarque-icon-192.png" alt="" width={35} height={35} priority />
          <span className="landing-brand-name">Albarque</span>
        </Link>
        <a className="secondary-button landing-signin" href={signInUrl}>
          {t("Sign in", "登录", "サインイン")}
        </a>
      </header>

      <article className="landing-legal-content">
        <p className="eyebrow">Albarque</p>
        <h1>{t("Security & Data Handling", "安全与数据处理说明", "セキュリティとデータ取り扱い")}</h1>
        <p className="landing-legal-effective">
          {t("Last updated: November 16, 2026", "最后更新：2026 年 11 月 16 日", "最終更新日：2026年11月16日")}
        </p>

        <section>
          <h2>{t("1. Supported & Prohibited Data", "1. 适用与禁止的数据类型", "1. 対象データと禁止事項")}</h2>
          <p>
            {t(
              "Albarque is designed for ordinary personal, academic, and day-to-day work email and calendar coordination. Do not connect mailboxes containing regulated healthcare (HIPAA), payment card (PCI-DSS), government-classified, or legally privileged/export-controlled records.",
              "Albarque 适用于普通个人、学术及日常工作邮件与日程管理。请勿连接包含受监管医疗数据（HIPAA）、支付卡信息（PCI-DSS）、涉密或受出口管制材料的邮箱。",
              "Albarqueは一般的な個人・学術・日常業務のメールおよび予定管理を対象としています。HIPAA、PCI-DSS、機密指定情報、法規制対象の機微情報を含むメールボックスは接続しないでください。",
            )}
          </p>
        </section>

        <section>
          <h2>{t("2. Data Flow & Model Handling", "2. 数据流向与模型处理", "2. データフローとモデル処理")}</h2>
          <p>
            {t(
              "Traffic flows from your browser over HTTPS to Albarque (hosted on Vercel), which persists tenant-isolated state in self-hosted Supabase/PostgreSQL with Row-Level Security (RLS). When AI assistance runs, bounded and secret-redacted excerpts are sent to the OpenAI API with store: false so prompts are not stored for model training.",
              "您的数据通过 HTTPS 从浏览器传输至 Vercel 托管的 Albarque 后端，并写入启用了行级安全策略（RLS）的自托管 Supabase/PostgreSQL 数据库。触发 AI 辅助时，仅发送经过裁剪与密钥脱敏的上下文至 OpenAI API，并强制携带 store: false 参数。",
              "通信はブラウザからHTTPS経由でVercel上のAlbarqueへ送信され、行レベルセキュリティ（RLS）を有効にしたセルフホストSupabase/PostgreSQLに保存されます。AI処理時は機密トークンをマスクした最小限の抜粋のみをstore: false設定でOpenAI APIへ送信します。",
            )}
          </p>
        </section>

        <section>
          <h2>{t("3. Agent & Action Safeguards", "3. 智能体隔离与发信确认", "3. エージェント隔離と送信確認")}</h2>
          <ul>
            <li>{t("New email accounts default to read-only mailbox sync and do not feed cross-user learning.", "新连接的邮箱默认只读（不向原邮箱回写），且不参与跨用户规则学习。", "新規接続アカウントは元のメールボックスに対して読み取り専用で開始し、他ユーザー学習には使用しません。")}</li>
            <li>{t("External webpage fetching is blocked in the same turn after reading private email, calendar, or memory records.", "在同一轮对话中读取邮件、日程或记忆后，系统会禁用外部网页抓取以防数据外泄。", "同一ターン内でメール・予定・メモリを参照した後の外部Web取得は自動的に遮断されます。")}</li>
            <li>{t("Chat-prepared email sends always require an explicit click on the confirmation card, highlighting external recipient domains.", "通过对话准备的邮件发送必须由用户点击确认卡片才会执行，并会标出外部域名收件人。", "チャットで作成した送信下書きは、外部ドメインの警告を含む確認カードの明示的なクリックなしに送信されません。")}</li>
          </ul>
        </section>

        <section>
          <h2>{t("4. Subprocessors", "4. 子处理方", "4. 委託先（サブプロセッサ）")}</h2>
          <ul>
            <li>Vercel — {t("Application hosting & serverless execution", "应用托管与无服务器计算", "アプリケーションホスティング")}</li>
            <li>Cloudflare — {t("DNS, TLS edge & tunnel routing", "DNS、TLS 边缘防护与安全隧道", "DNS・TLS・トンネルルーティング")}</li>
            <li>OpenAI API — {t("Model inference (store: false)", "模型推理（store: false）", "モデル推論（store: false）")}</li>
            <li>Resend — {t("Transactional & forwarding email delivery", "事务邮件与转发路由", "トランザクションメール配信")}</li>
            <li>Google / Microsoft — {t("Only when you explicitly connect Gmail, Calendar, or Outlook", "仅在您主动授权连接时使用", "ユーザーが明示的に連携した場合のみ")}</li>
          </ul>
        </section>

        <section>
          <h2>{t("5. Retention, Deletion & Backups", "5. 数据保留、删除与备份", "5. 保持・削除・バックアップ")}</h2>
          <p>
            {t(
              "You can disconnect any email account with the option to immediately purge all imported messages and drafts, or permanently delete your entire account in Settings → Danger Zone (revoking OAuth tokens, deleting storage objects, and erasing your Auth identity). Encrypted Restic database backups age out automatically under retention rotation.",
              "您可以在邮箱设置中断开连接并立即清除该邮箱导入的所有邮件与草稿，或在「设置 → 危险操作」中永久删除整个账号（撤销 OAuth 授权、清理存储文件并注销身份）。加密备份会按轮换周期自动过期清除。",
              "設定画面からメールアカウントの接続解除と同時に取り込み済みメール・下書きを完全削除でき、アカウント削除ではOAuth権限の取り消し、ストレージ削除、認証IDの消去を一括で行います。暗号化バックアップは保持ローテーションに従い自動失効します。",
            )}
          </p>
        </section>
      </article>

      <footer className="landing-footer">
        <span>{`© ${year} Albarque`}</span>
        <nav className="landing-footer-links" aria-label="Footer">
          <Link href={"/" as never}>{t("Home", "首页", "ホーム")}</Link>
          <Link href={"/privacy" as never}>{t("Privacy", "隐私政策", "プライバシー")}</Link>
          <Link href={"/terms" as never}>{t("Terms", "服务条款", "利用規約")}</Link>
          <Link href={"/security" as never}>{t("Security", "安全说明", "セキュリティ")}</Link>
          <a href={signInUrl}>{t("Sign in", "登录", "サインイン")}</a>
        </nav>
      </footer>
    </main>
  );
}
