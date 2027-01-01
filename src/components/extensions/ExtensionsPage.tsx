"use client";
import { useBrowserState } from "@/lib/use-render-inputs";
import { useEffect, useMemo, useRef, useState } from "react";
import { useLocale } from "next-intl";
import { ArrowDown, ArrowUp, BadgeCheck, Download, ExternalLink, HeartHandshake, Pin, PinOff, Search, Bell, CalendarPlus, ChevronRight, Database, ImageIcon, Info, Mail, MapPin, Paperclip, Sparkles, Trash2, X } from "lucide-react";
import type { ExtensionManifest, ExtensionPermission } from "@/lib/extensions/manifest";
import { partnerId, WORKOUT } from "@/lib/extensions/access";
import { hasAssistant } from "@/lib/extensions/edition";
import { SetupChoices, PartnerBadge, useSetup } from "./SetupChoices";
import { EXPENSE_BOOK } from "@/lib/extensions/bills";
import { ExtensionIcon } from "./ExtensionIcon";
import { announceExtensionsChanged, extensionsApi, replaceQuery, useGo, useInstalledExtensions, type ExtensionListing } from "./extensions-client";
import { copyFor, permissionCopy, permissionSummary, text, tierCopy, usedPermissions, type Copy } from "./copy";
import styles from "./extensions.module.css";
import { WorkspacePageHeader } from "@/components/manager-workspace/page-header";
import { WorkspaceTabs } from "@/components/primitives/WorkspaceTabs";
type Tab = "store" | "installed";
function initialTab(): Tab {
  if (typeof window === "undefined") return "store";
  return new URLSearchParams(window.location.search).get("tab") === "installed" ? "installed" : "store";
}
/** The Extensions page: the store, and what is installed. */
export function ExtensionsPage() {
  const locale = useLocale();
  const copy = copyFor(locale);
  const listings = useInstalledExtensions();
  const [tab, setTab] = useBrowserState<Tab>("store", initialTab);
  const [query, setQuery] = useState("");
  const [detail, setDetail] = useBrowserState<string | null>(null, () => new URLSearchParams(window.location.search).get("manage"));
  const switchTab = (next: Tab) => {
    setTab(next);
    replaceQuery(next === "installed" ? "/extensions?tab=installed" : "/extensions");
  };
  const installed = (listings ?? []).filter((l) => l.install);
  const selected = listings?.find((l) => l.manifest.id === detail);

  return (
    <div className={styles.shell}>
      <WorkspacePageHeader eyebrow={copy("Extensions", "扩展", "拡張機能")}
        title={copy(
          "Choose the extensions you want to use.",
          "选择想使用的扩展。",
          "使用する拡張機能を選択してください。",
        )}
        tabs={<WorkspaceTabs label={copy("Extensions", "扩展", "拡張機能")} value={tab} onChange={switchTab}
          items={[
            { value: "store", label: copy("Store", "商店", "ストア") },
            { value: "installed", label: copy("Installed", "已安装", "インストール済み"), count: installed.length || undefined },
          ]} />} />
      <div className={`om-main-scroll ${styles.page}`}>
      {listings === null ? <p className={styles.muted}>{copy("Loading…", "加载中…", "読み込み中…")}</p>
        : tab === "store" ? <Store listings={listings} query={query} onQuery={setQuery} onOpen={setDetail} copy={copy} locale={locale} />
        : <Installed listings={installed} copy={copy} locale={locale} onOpen={setDetail} />}
      </div>
      {selected ? <ExtensionDetail key={selected.manifest.id} partner={listings?.find(l => l.manifest.id === partnerId(selected.manifest.id))} listing={selected} installedCount={installed.length} onClose={() => setDetail(null)} copy={copy} locale={locale} /> : null}
    </div>
  );
}
function matches(manifest: ExtensionManifest, query: string, locale: string) {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [text(manifest.name, locale), text(manifest.summary, locale), manifest.name.en, manifest.summary.en, ...(manifest.topics ?? [])].some((s) => s.toLowerCase().includes(q));
}
function Store({ listings, query, onQuery, onOpen, copy, locale }: { listings: ExtensionListing[]; query: string; onQuery: (q: string) => void; onOpen: (id: string) => void; copy: Copy; locale: string }) {
  const shown = listings.filter((l) => matches(l.manifest, query, locale));
  const section = (tier: "official" | "verified" | "community", lead: string, empty: string) => {
    const items = shown.filter((l) => l.manifest.tier === tier);
    return (
      <section className={styles.section} aria-labelledby={`store-${tier}`}>
        <div className={styles.sectionHead}>
          <h2 id={`store-${tier}`} className={styles.sectionTitle}>{tierCopy(tier, copy)}</h2>
          <p className={styles.sectionLead}>{lead}</p>
        </div>
        {items.length ? (
          <div className={styles.grid}>{items.map((l) => <StoreCard key={l.manifest.id} partner={listings.find(item => item.manifest.id === partnerId(l.manifest.id))} listing={l} onOpen={onOpen} copy={copy} locale={locale} />)}</div>
        ) : <p className={styles.empty}>{query ? copy("Nothing matches your search here.", "这里没有符合搜索的内容。", "ここには検索に一致するものがありません。") : empty}</p>}
      </section>
    );
  };
  return (
    <>
      <label className={styles.search}>
        <Search size={16} aria-hidden="true" />
        <input type="search" value={query} onChange={(e) => onQuery(e.target.value)} placeholder={copy("Search extensions", "搜索扩展", "拡張機能を検索")} aria-label={copy("Search extensions", "搜索扩展", "拡張機能を検索")} />
      </label>
      {section("official", copy("Made and maintained by the Albarque project.", "由 Albarque 项目制作和维护。", "Albarque プロジェクトが作成・保守しています。"), copy("No official extensions match.", "没有匹配的官方扩展。", "一致する公式拡張機能はありません。"))}
      {section("verified", copy("Built by the community and reviewed by Albarque.", "由社区制作，经 Albarque 审核。", "コミュニティが作成し、Albarque が審査しています。"), copy("Reviewed community extensions will appear here once the developer preview opens.", "开发者预览开放后，经审核的社区扩展会出现在这里。", "開発者プレビューの開始後、審査済みのコミュニティ拡張機能がここに表示されます。"))}
      {section("community", copy("Checked automatically, not reviewed by Albarque.", "仅经过自动检查，未经 Albarque 审核。", "自動チェックのみで、Albarque は審査していません。"), copy("Community extensions open later, by invitation first.", "社区扩展稍后开放，先邀请制。", "コミュニティ拡張機能は後日、まず招待制で公開されます。"))}
    </>
  );
}
function PermissionIcons({ manifest, copy }: { manifest: ExtensionManifest; copy: Copy }) {
  const tags = [
    ...(usedPermissions(manifest).includes("ai.vision") ? [copy("Photos", "照片", "写真")] : []),
    ...((manifest.permissions as string[]).includes("mail.match") ? [copy("Chosen mail", "所选邮件", "選んだメール")] : []),
    ...(manifest.dataTags?.includes("health") ? [copy("Health data", "健康数据", "健康データ")] : []),
    ...(manifest.dataTags?.includes("money") ? [copy("Money data", "财务数据", "お金のデータ")] : []),
    ...(manifest.dataTags?.includes("personal") ? [copy("Private writing", "私人记录", "個人的な記録")] : []),
    ...(!hasAssistant(manifest) ? [] : !manifest.permissions.includes("ai") ? [copy("Alba can't read it", "Alba 无法读取", "Alba は読めません")] : manifest.companion ? [copy("Alba reads it only if you allow", "只有你允许 Alba 才会读", "許可したときだけ Alba が読みます")] : []),
  ];
  return tags.length ? <ul className={styles.tags}>{tags.map((t) => <li key={t}>{t}</li>)}</ul> : null;
}
function StoreCard({ listing, partner, onOpen, copy, locale }: { listing: ExtensionListing; partner?: ExtensionListing; onOpen: (id: string) => void; copy: Copy; locale: string }) {
  const { manifest, install } = listing;
  return (
    <button type="button" className={styles.card} onClick={() => onOpen(manifest.id)}>
      <span className={styles.cardIcon} data-icon={manifest.icon}><ExtensionIcon name={manifest.icon} size={22} /></span>
      <span className={styles.cardBody}>
        <span className={styles.cardTitleRow}>
          <span className={styles.cardTitle}>{text(manifest.name, locale)}</span>
          {manifest.tier === "official" ? <span className={styles.badge}><BadgeCheck size={12} aria-hidden="true" />{tierCopy("official", copy)}</span> : null}
        </span>
        <span className={styles.cardSummary}>{text(manifest.summary, locale)}</span>
        <span className={styles.cardMeta}>
          {install ? <span className={styles.installedMark}>{copy("Installed", "已安装", "インストール済み")}</span> : <span>{copy("Free", "免费", "無料")}</span>}
          <span aria-hidden="true">·</span><span>{manifest.author}</span>
        </span>
        {partner && <PartnerBadge {...{ listing, partner, copy, locale }} />}
        {manifest.id === WORKOUT && <span className={styles.badge}>{copy("Preview", "预览", "プレビュー")}</span>}
        <PermissionIcons manifest={manifest} copy={copy} />
      </span>
    </button>
  );
}
const permissionIcons: Record<ExtensionPermission, typeof Mail> = {
  ai: Sparkles, "ai.vision": ImageIcon, "chat.attachments": Paperclip, notifications: Bell,
  "context.read": Search, "mail.match": Mail, media: ImageIcon, "workspace.propose": CalendarPlus, maps: MapPin,
};
/** What an extension does and may use, with the choices to install it. `stay` keeps the current page open afterwards. */
export function ExtensionDetail({ listing, partner, installedCount, onClose, stay = false, copy, locale }: { listing: ExtensionListing; partner?: ExtensionListing; installedCount: number; onClose: () => void; stay?: boolean; copy: Copy; locale: string }) {
  const { manifest, install, state } = listing;
  const go = useGo();
  const [pin, setPin] = useState(install?.pinned ?? installedCount < 3);
  const setup = useSetup(listing, partner, locale);
  const dialog = useRef<HTMLFormElement>(null);
  useEffect(() => {
    const previous = document.activeElement;
    dialog.current?.querySelector("button")?.focus();
    return () => { if (previous instanceof HTMLElement) previous.focus(); };
  }, []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onClose();
      if (e.key !== "Tab" || !dialog.current) return;
      const controls = [...dialog.current.querySelectorAll<HTMLElement>("button:not(:disabled), input, select, summary, a")].filter(el => el.getClientRects().length);
      if (document.activeElement === (e.shiftKey ? controls[0] : controls.at(-1))) {
        e.preventDefault();
        (e.shiftKey ? controls.at(-1) : controls[0])?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, busy]);
  const install_ = async () => {
    setBusy(true); setError(null);
    try {
      await extensionsApi.install(manifest.id, pin, setup.choice);
      announceExtensionsChanged();
      if (!stay && (setup.fresh || setup.senders)) go(`/extensions/${manifest.toolPrefix}${setup.senders ? "?view=sources" : ""}`);
      onClose();
    } catch (reason) {
      const status = (reason as { status?: number }).status;
      setError(status === 423 ? copy("Unlock this extension first.", "请先解锁此扩展。", "先にロックを解除してください。")
        : status === 409 ? copy("Access changed. Reopen setup to review it.", "权限已变更。请重新打开设置。", "権限が変わりました。設定を開き直してください。")
        : copy("Could not save. Check your choices and try again.", "无法保存，请检查设置并重试。", "保存できませんでした。設定を確認し、再試行してください。"));
    } finally { setBusy(false); }
  };
  const assistant = hasAssistant(manifest);
  const used = usedPermissions(manifest);
  // Only an extension Alba can use sends anything to the AI provider.
  const sensitive = Boolean(manifest.dataTags?.length) && used.includes("ai");
  const suggests = assistant && manifest.views.some((v) => v.blocks.some((b) => b.type === "suggestSenders"));
  const mail = manifest.permissions.includes("mail.match");
  const name = text(manifest.name, locale);
  const permissions: ExtensionPermission[] = used.filter((p) => p !== "ai.vision" && p !== "mail.match");
  if (mail) permissions.unshift("mail.match");
  return (
    <div className={styles.overlay} onMouseDown={(e) => { if (!busy && e.target === e.currentTarget) onClose(); }}>
      <form ref={dialog} onSubmit={e => { e.preventDefault(); if (!busy) void install_(); }} className={styles.sheet} role="dialog" aria-modal="true" aria-labelledby="extension-detail-title">
        <div className={styles.detailBody}>
          <button type="button" className={styles.close} disabled={busy} onClick={onClose} aria-label={copy("Close", "关闭", "閉じる")}><X size={18} /></button>
          <div className={styles.detailHead}>
            <span className={styles.detailIcon} data-icon={manifest.icon}><ExtensionIcon name={manifest.icon} size={28} /></span>
            <div>
              <h2 id="extension-detail-title" className={styles.detailTitle}>{name}</h2>
              <p className={styles.detailMeta}>
                <span className={styles.badge}><BadgeCheck size={12} aria-hidden="true" />{tierCopy(manifest.tier, copy)}</span>
                <span>{manifest.author}</span>
              </p>
            </div>
          </div>
          <p className={styles.detailText}>{text(manifest.summary, locale)}</p>
          <SetupChoices {...{ listing, partner, setup, copy, locale }} />
          <h3 className={styles.detailSubhead}>{copy("Permissions", "权限", "権限")}</h3>
          <ul className={styles.permissions}>
            {permissions.filter(p => state !== "needs_consent" || !install?.grantedPermissions?.includes(p)).map((p) => {
              const Icon = permissionIcons[p];
              const c = permissionSummary(p, copy, manifest, suggests);
              return <li key={p}><Icon size={18} aria-hidden="true" /><div><strong>{c.title}</strong><span>{c.detail}</span></div></li>;
            })}
            <li><Database size={18} aria-hidden="true" /><div>
              <strong>{copy("Storage", "存储", "保存先")}</strong>
              <span>{process.env.NEXT_PUBLIC_ALBARQUE_LOCAL === "1" ? copy("Records stay on this computer. Export or delete them anytime.", "记录保存在这台电脑上，可随时导出或删除。", "記録はこのパソコンに保存され、いつでも書き出しや削除ができます。")
                : copy("Your workspace stores these records. Export or delete them anytime.", "记录保存在工作区中，可随时导出或删除。", "記録はワークスペースに保存され、いつでも書き出しや削除ができます。")}</span>
            </div></li>
          </ul>
          {manifest.id === EXPENSE_BOOK && assistant && <p className={styles.detailNotice}><Info size={16} aria-hidden="true" />{copy(
            "Optional online lookup sends only the billing domain to your search provider.",
            "开启在线查找后，只会向搜索服务发送账单的收款方域名。",
            "オンライン検索をオンにすると、請求元のドメインだけが検索サービスに送られます。",
          )}</p>}
          {manifest.id === "org.albarque.nutrition" && <p className={styles.detailNotice}><Info size={16} aria-hidden="true" />{copy(
            "Nutrition has no direct access to mail or other extensions’ records. Its estimates are not medical advice.",
            "营养记录无法读取邮件或其他扩展的记录。估算结果不构成医疗建议。",
            "メールや他の拡張機能の記録は読み取れません。推定値は医療上の助言ではありません。",
          )}</p>}
          {sensitive && manifest.companion ? <p className={styles.note}>{copy(
            "Alba reads eligible text through your AI provider after you opt in. Private entries and photos are not sent for reading. Turning reading off leaves earlier chats and memories in place. Use Forget to remove learned information.",
            "开启后，Alba 会通过 AI 服务阅读符合条件的文字。不会发送私密日记或照片。关闭阅读不会清除已有的聊天和记忆。可使用忘记功能移除已学内容。",
            "許可後、Alba は AI プロバイダーを通じて対象の本文を読みます。非公開の日記と写真は送りません。オフにしても過去のチャットや記憶は残ります。覚えた情報は忘れさせることができます。",
          )}</p> : null}
          <details className={styles.detailDisclosure}>
            <summary><ChevronRight size={16} aria-hidden="true" />{copy("Privacy and permission details", "隐私和权限详情", "プライバシーと権限の詳細")}</summary>
            {used.map((p) => {
              const c = permissionCopy(p, copy, suggests, assistant);
              return <p key={p}><strong>{c.title}</strong> {c.detail}</p>;
            })}
            <p>{mail ? (suggests ? copy(
              "It can't open any other mail, your passwords or keys, or other extensions' data. Sender suggestions only look at who recent mail is from and its subject.",
              "它无法打开其他邮件、你的密码或密钥，也无法读取其他扩展的数据。推荐发件人时只会查看近期邮件的发件人和主题。",
              "それ以外のメール、パスワードやキー、他の拡張機能のデータは開けません。送信元の候補は、最近のメールの差出人と件名だけから探します。",
            ) : copy(
              "It can't read any other mail, your passwords or keys, or other extensions' data.",
              "它无法读取其他邮件、你的密码或密钥，也无法读取其他扩展的数据。",
              "それ以外のメール、パスワードやキー、他の拡張機能のデータは読み取れません。",
            )) : copy(
              "It can't read your mail, passwords or keys, or other extensions' data.",
              "它无法读取你的邮件、密码或密钥，也无法读取其他扩展的数据。",
              "メール、パスワードやキー、他の拡張機能のデータは読み取れません。",
            )}</p>
            {manifest.id !== EXPENSE_BOOK && !manifest.permissions.includes("maps") && <p>{copy(
              "The extension has no direct internet access.",
              "扩展无法直接访问互联网。",
              "拡張機能はインターネットに直接アクセスできません。",
            )}</p>}
            <p>{copy("Each extension has its own records. When you connect two extensions, Albarque combines the selected summaries for you.", "扩展各自保存记录。连接两项扩展后，Albarque 会合并所选摘要。", "記録は拡張機能ごとに保存されます。連携を許可すると、Albarque が対象の集計を組み合わせます。")}</p>
            {sensitive && !manifest.companion && <p>{copy(
              "Chats are saved as usual. Turning off Alba stops future reads. It cannot recall information already sent to a provider.",
              "聊天照常保存。关闭 Alba 会停止后续读取，但无法撤回已发送给服务商的信息。",
              "チャットは通常どおり保存されます。Alba をオフにすると以後の読み取りは止まります。送信済みの情報は取り消せません。",
            )}</p>}
          </details>
          <details className={styles.detailDisclosure}>
            <summary><ChevronRight size={16} aria-hidden="true" />{copy("About " + name, "关于" + name, name + " について")}</summary>
            {manifest.description && <p>{text(manifest.description, locale)}</p>}
            <p className={styles.detailMeta}><span>{copy("Version", "版本", "バージョン")} {manifest.version}</span><span aria-hidden="true">·</span><span>{manifest.licence}</span></p>
            {manifest.funding ? (
              <a className={styles.funding} href={manifest.funding.url} target="_blank" rel="noopener noreferrer">
                <HeartHandshake size={14} aria-hidden="true" />{copy("Support the author", "支持作者", "作者を支援")}<ExternalLink size={12} aria-hidden="true" />
              </a>
            ) : null}
            <p className={styles.fine}>{copy("Extensions are always free. Albarque never charges for them.", "扩展永远免费，Albarque 从不收费。", "拡張機能はいつでも無料です。Albarque が料金を請求することはありません。")}</p>
          </details>
        </div>
        <div className={styles.detailActions}>
          {error ? <p className={styles.error} role="alert">{error}</p> : null}
          {setup.fresh && <label className={styles.check}><input type="checkbox" checked={pin} onChange={e => setPin(e.target.checked)} />{copy("Pin to the top bar", "固定到顶部栏", "上部バーに固定")}</label>}
          {state === "ready" && <button type="button" className="om-button om-button-quiet" disabled={busy} onClick={() => go(`/extensions/${manifest.toolPrefix}`)}>{copy("Open", "打开", "開く")}</button>}
          <button type="button" className="om-button" disabled={busy} onClick={onClose}>{copy("Cancel", "取消", "キャンセル")}</button>
          <button type="submit" className="om-button om-button-primary" disabled={busy}>
            {setup.fresh ? copy("Agree and install", "同意并安装", "同意してインストール") : state === "needs_consent" ? copy("Agree and update", "同意并更新", "同意して更新") : copy("Save choices", "保存设置", "設定を保存")}
          </button>
        </div>
      </form>
    </div>
  );
}
function Installed({ listings, copy, locale, onOpen }: { listings: ExtensionListing[]; copy: Copy; locale: string; onOpen: (id: string) => void }) {
  const go = useGo();
  const [removing, setRemoving] = useState<string | null>(null);
  const pinned = useMemo(() => listings.filter((l) => l.install?.pinned).sort((a, b) => (a.install!.pinOrder - b.install!.pinOrder)), [listings]);
  if (!listings.length) {
    return <p className={styles.empty}>{copy("Nothing installed yet. Pick one from the Store.", "还没有安装任何扩展。去商店挑一个吧。", "まだ何もインストールしていません。ストアから選んでください。")}</p>;
  }
  const update = async (id: string, patch: Parameters<typeof extensionsApi.update>[1]) => {
    await extensionsApi.update(id, patch).catch(() => undefined);
    announceExtensionsChanged();
  };
  const move = async (id: string, by: -1 | 1) => {
    const order = pinned.map((l) => l.manifest.id);
    const from = order.indexOf(id), to = from + by;
    if (from < 0 || to < 0 || to >= order.length) return;
    [order[from], order[to]] = [order[to], order[from]];
    await Promise.all(order.map((pid, index) => extensionsApi.update(pid, { pinOrder: index }).catch(() => undefined)));
    announceExtensionsChanged();
  };
  return (
    <ul className={styles.installedList}>
      {listings.map(({ manifest, install, state }) => {
        const pinIndex = pinned.findIndex((l) => l.manifest.id === manifest.id);
        return (
          <li key={manifest.id} className={styles.installedRow}>
            <span className={styles.cardIcon} data-icon={manifest.icon}><ExtensionIcon name={manifest.icon} size={20} /></span>
            <div className={styles.installedMain}>
              <button type="button" className={styles.linkButton} onClick={() => state === "ready" ? go(`/extensions/${manifest.toolPrefix}`) : onOpen(manifest.id)}>{text(manifest.name, locale)}</button>
              <span className={styles.muted}>
                {state === "needs_consent" ? copy("Needs your OK for new permissions", "新权限需要你的同意", "新しい権限に同意が必要です")
                  : state === "disabled" ? copy("Turned off", "已关闭", "オフ")
                  : `${tierCopy(manifest.tier, copy)} · ${copy("Version", "版本", "バージョン")} ${manifest.version}`}
              </span>
            </div>
            <div className={styles.installedActions}>
              <label className={styles.switch}>
                <input type="checkbox" role="switch" checked={install!.enabled} onChange={(e) => update(manifest.id, { enabled: e.target.checked })} />
                <span>{copy("On", "开启", "オン")}</span>
              </label>
              <button type="button" className="om-button om-button-quiet" aria-pressed={install!.pinned} onClick={() => update(manifest.id, { pinned: !install!.pinned, pinOrder: pinned.length })} title={install!.pinned ? copy("Unpin from the top bar", "从顶部栏取消固定", "上部バーから外す") : copy("Pin to the top bar", "固定到顶部栏", "上部バーに固定")}>
                {install!.pinned ? <PinOff size={14} aria-hidden="true" /> : <Pin size={14} aria-hidden="true" />}
                {install!.pinned ? copy("Unpin", "取消固定", "固定を解除") : copy("Pin", "固定", "固定")}
              </button>
              {install!.pinned ? (
                <span className={styles.orderButtons}>
                  <button type="button" className="om-button om-button-quiet" disabled={pinIndex <= 0} onClick={() => move(manifest.id, -1)} aria-label={copy("Move left in the top bar", "在顶部栏中左移", "上部バーで左へ")}><ArrowUp size={14} /></button>
                  <button type="button" className="om-button om-button-quiet" disabled={pinIndex === pinned.length - 1} onClick={() => move(manifest.id, 1)} aria-label={copy("Move right in the top bar", "在顶部栏中右移", "上部バーで右へ")}><ArrowDown size={14} /></button>
                </span>
              ) : null}
              <button type="button" className="om-button om-button-quiet" onClick={() => onOpen(manifest.id)}>{copy("Manage", "管理", "管理")}</button>
              <a className="om-button om-button-quiet" href={extensionsApi.exportHref(manifest.id)} download><Download size={14} aria-hidden="true" />{copy("Export", "导出", "書き出し")}</a>
              <button type="button" className="om-button om-button-quiet" onClick={() => setRemoving(manifest.id)}><Trash2 size={14} aria-hidden="true" />{copy("Uninstall", "卸载", "アンインストール")}</button>
            </div>
            {removing === manifest.id ? (
              <UninstallPrompt name={text(manifest.name, locale)} copy={copy} onCancel={() => setRemoving(null)} onConfirm={async (deleteData) => {
                const locked = await extensionsApi.uninstall(manifest.id, deleteData).then(() => false, (error: { status?: number }) => error?.status === 423);
                if (locked) return "locked";
                setRemoving(null);
                announceExtensionsChanged();
              }} />
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
function UninstallPrompt({ name, copy, onCancel, onConfirm }: { name: string; copy: Copy; onCancel: () => void; onConfirm: (deleteData: boolean) => Promise<"locked" | void> }) {
  const [deleteData, setDeleteData] = useState(false);
  const [locked, setLocked] = useState(false);
  return (
    <div className={styles.uninstall} role="group" aria-label={copy("Uninstall", "卸载", "アンインストール")}>
      <p>{copy(`Uninstall ${name}?`, `卸载${name}？`, `${name}をアンインストールしますか？`)}</p>
      <label className={styles.check}><input type="radio" name="uninstall-data" checked={!deleteData} onChange={() => setDeleteData(false)} />{copy("Keep my data, so a reinstall picks it up", "保留我的数据，重新安装后可继续使用", "データを残す（再インストールで引き継げます）")}</label>
      <label className={styles.check}><input type="radio" name="uninstall-data" checked={deleteData} onChange={() => setDeleteData(true)} />{copy("Delete all its data now. This can't be undone.", "立即删除它的所有数据，无法撤销。", "今すぐすべてのデータを削除する（元に戻せません）")}</label>
      {locked ? <p role="alert">{copy(`${name} is locked. Open it and enter your PIN, then uninstall.`, `${name}已上锁。请先打开它并输入 PIN，再卸载。`, `${name}はロックされています。開いて PIN を入力してから、アンインストールしてください。`)}</p> : null}
      <div className={styles.uninstallActions}>
        <button type="button" className="om-button om-button-quiet" onClick={onCancel}>{copy("Cancel", "取消", "キャンセル")}</button>
        <button type="button" className={deleteData ? "om-button om-button-danger" : "om-button om-button-primary"} onClick={() => { void onConfirm(deleteData).then((result) => setLocked(result === "locked")); }}>{copy("Uninstall", "卸载", "アンインストール")}</button>
      </div>
    </div>
  );
}
