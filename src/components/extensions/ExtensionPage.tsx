"use client";
import { useBrowserState } from "@/lib/use-render-inputs";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocale } from "next-intl";
import { Lock, MessageCircle, Settings2 } from "lucide-react";
import type { ResolvedBlock, ViewMissingInputs } from "@/lib/server/extensions/runtime";
import { TrainingReview } from "./TrainingReview";
import type { TrainingOverview } from "@/lib/server/extensions/training";
import { chatRead, NUTRITION, partnerId } from "@/lib/extensions/access";
import { hasAssistant } from "@/lib/extensions/edition";
import { Blocks } from "./ExtensionView";
import { askAlbaHref, extensionsApi, onExtensionsChanged, replaceQuery, useGo, type ExtensionListing } from "./extensions-client";
import { copyFor, text, tierCopy } from "./copy";
import { applyFieldOverrides, type FieldOverride } from "@/lib/extensions/options";
import type { Period } from "@/lib/extensions/records";
import type { NutritionData } from "@/lib/extensions/nutrition/model";
import { NutritionView } from "./nutrition/NutritionView";
import { createSaves } from "./nutrition/use-nutrition";
import { lockApi, LockScreen, useLockKeeper } from "./Lock";
import styles from "./extensions.module.css";
import { WorkspacePageHeader } from "@/components/manager-workspace/page-header";
import { useWalkthrough, WalkthroughButton, WalkthroughOffer, WalkthroughPlayer } from "./walkthrough";
type ResolvedView = { connected?: TrainingOverview; view: string; today: string; blocks: ResolvedBlock[]; missing: ViewMissingInputs[]; fields?: FieldOverride[]; nutrition?: NutritionData };
function p_note(period: Period, lang: "en" | "zh" | "ja") {
  if (period === "month") return lang === "zh" ? "与上月同一天之前对比" : lang === "ja" ? "先月の同じ日までと比較" : "Compared with last month up to the same day";
  if (period === "last_month") return lang === "zh" ? "与前一个月对比" : lang === "ja" ? "その前の月と比較" : "Compared with the month before";
  if (lang === "zh") return `不含今天，与之前 ${period} 天对比`;
  if (lang === "ja") return `今日を除き、その前の${period}日と比較`;
  return `Complete days, compared with the ${period} before`;
}
/** One installed extension: its views as tabs, drawn with the view kit. */
export function ExtensionPage({ slug }: { slug: string }) {
  const locale = useLocale();
  const copy = copyFor(locale);
  const go = useGo();
  const [listing, setListing] = useState<ExtensionListing | null | undefined>(undefined);
  const [selectedView, setViewId] = useState<string | null>(null);
  const [view, setView] = useState<ResolvedView | null>(null);
  const [failed, setFailed] = useState(false);
  const [locked, setLocked] = useState(false);
  const [days, setDays] = useState<7 | 30>(7);
  const [month, setMonth] = useState<"month" | "last_month">("month");
  const [loads, setLoads] = useState(0);
  const [saves] = useState(createSaves);
  // The day a journal view looks at (its month or year). A link from Calendar names it with ?date=.
  const [at, setAt] = useState<string | undefined>(() => {
    if (typeof window === "undefined") return undefined;
    const date = new URLSearchParams(window.location.search).get("date");
    return date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : undefined;
  });

  useEffect(() => {
    let active = true;
    const load = () => extensionsApi.list().then((r) => {
      if (active) setListing(r.extensions.find((l) => l.manifest.toolPrefix === slug) ?? null);
    }).catch(() => { if (active) setListing((now) => now ?? null); });
    void load();
    const stop = onExtensionsChanged(() => void load());
    return () => { active = false; stop(); };
  }, [slug]);

  const [requested] = useBrowserState<string | null>(null, () => new URLSearchParams(window.location.search).get("view"));
  const viewId = selectedView ?? listing?.manifest.views.find(view => view.id === requested)?.id ?? listing?.manifest.views[0]?.id;

  const id = listing?.manifest.id;
  const tour = useWalkthrough(id);
  const periods = listing?.manifest.views.find((v) => v.id === viewId)?.periods;
  const period: Period = periods === "months" ? month : days;
  // Bumped by every view request and on lock, so a late answer for another view or from before the lock is dropped.
  // `locking` is set as soon as locking starts and cleared on unlock, so no new request starts in between.
  const lockEpoch = useRef(0);
  const locking = useRef(false);
  const startLock = useCallback(() => {
    if (!locking.current) lockEpoch.current++;
    locking.current = true;
  }, []);
  const showLock = useCallback(() => {
    startLock();
    setLocked(true);
    setView(null);
  }, [startLock]);
  const load = useCallback((preserveDraft = false) => {
    if (!viewId || !id || listing?.state !== "ready" || locking.current) return;
    setFailed(false);
    const epoch = ++lockEpoch.current;
    return extensionsApi.view<ResolvedView>(id, viewId, locale, period, at).then((next) => {
      if (epoch !== lockEpoch.current) return;
      // A new initial object would reset the single-record form even with a stable React key.
      // The Nutrition screens keep their own drafts, so they take the whole new view.
      if (preserveDraft && partnerId(id) && !next.nutrition) {
        setView(prev => prev?.view === next.view ? { ...prev, connected: next.connected } : next);
      } else {
        setView(next);
        if (!preserveDraft) setLoads((n) => n + 1);
      }
    })
      .catch((error: { status?: number }) => {
        if (epoch !== lockEpoch.current) return;
        if (error.status === 423) showLock(); else if (!preserveDraft || id === NUTRITION) setFailed(true);
      });
  }, [id, viewId, locale, listing?.state, period, at, showLock]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if ((viewId !== "bills" && !partnerId(listing?.manifest.id ?? "")) || listing?.state !== "ready") return;
    const refresh = () => {
      // Recheck grants on focus without unmounting an editor with an unsaved draft.
      setView(prev => prev?.connected ? { ...prev, connected: undefined } : prev);
      void load(true);
    };
    const stop = onExtensionsChanged(refresh);
    window.addEventListener("focus", refresh);
    return () => { stop(); window.removeEventListener("focus", refresh); };
  }, [viewId, listing?.state, listing?.manifest.id, load]);
  const lockEnabled = Boolean(listing?.install?.settings.lockSummary?.enabled);
  useLockKeeper(id, lockEnabled && !locked && listing?.state === "ready", showLock);

  if (listing === undefined) return <div className={`om-main-scroll ${styles.page}`}><p className={styles.muted}>{copy("Loading…", "加载中…", "読み込み中…")}</p></div>;
  if (listing === null || !listing.install) {
    return (
      <div className={`om-main-scroll ${styles.page}`}>
        <p className={styles.empty}>{copy("This extension isn't installed.", "这个扩展尚未安装。", "この拡張機能はインストールされていません。")}</p>
        <button type="button" className="om-button" onClick={() => go("/extensions")}>{copy("Go to the Store", "前往商店", "ストアへ")}</button>
      </div>
    );
  }
  const { state } = listing;
  const assistant = hasAssistant(listing.manifest);
  // The owner turned chat off. Without an assistant there was nothing to turn off.
  const manual = assistant && !chatRead(listing.install.settings?.access);
  const processing = listing.install.settings?.access?.read !== false;
  const visible = (blocks: ResolvedBlock[]) => blocks.filter(b => b.type === "prompts" ? assistant && !manual :
    processing || !["import", "mail", "suggestSenders", "optionTips"].includes(b.type));
  // The user's own category names and hidden ones come with each view.
  const manifest = applyFieldOverrides(listing.manifest, view?.fields);
  const selectView = (next: string) => {
    // Nothing would load the open view again.
    if (next === viewId && (id !== NUTRITION || at === undefined)) return;
    setViewId(next);
    // The same view on another day stays on screen until that day is here.
    if (next !== viewId) setView(null);
    if (id === NUTRITION) setAt(undefined);
    replaceQuery(`/extensions/${slug}?view=${encodeURIComponent(next)}`);
  };
  const openDay = (date?: string) => {
    if (viewId !== "today") selectView("today");
    setAt(date);
    replaceQuery(`/extensions/${slug}?view=today${date ? `&date=${date}` : ""}`);
  };
  const shown = view?.view === viewId ? view : null;
  const training = shown?.connected && !manual ? <TrainingReview key={shown.connected.review?.revision} data={shown.connected} nutrition={id === NUTRITION} assistant={assistant} copy={copy} reload={() => load()} /> : null;
  const formView = (collection: string) => manifest.views.find((v) => v.blocks.some((b) => b.type === "form" && b.collection === collection));

  return (
    <div className={styles.shell}>
      <WorkspacePageHeader eyebrow={text(manifest.name, locale)}
        title={tierCopy(manifest.tier, copy)}
        tabs={state === "ready" && !locked ? <nav className="om-workspace-tabs" aria-label={copy("Views", "视图", "ビュー")}>
          {manifest.views.map((v) => (
            <button key={v.id} type="button" data-tour={`view-${v.id}`} aria-current={v.id === viewId ? "page" : undefined} onClick={() => selectView(v.id)}>{text(v.label, locale)}</button>
          ))}
        </nav> : undefined}
        actions={<>
          {assistant && !manual && manifest.permissions.includes("ai") && manifest.tools.length ? <a className="om-button om-button-secondary" href={askAlbaHref("")} onClick={(e) => { e.preventDefault(); go(askAlbaHref(copy(`Open ${manifest.name.en}. `, `打开${text(manifest.name, locale)}。`, `${text(manifest.name, locale)}を開いて。`))); }}>
            <MessageCircle size={14} aria-hidden="true" />{copy("Ask Alba", "问 Alba", "Alba に聞く")}
          </a> : null}
          {state === "ready" && !locked ? <WalkthroughButton tour={tour} locale={locale} /> : null}
          {lockEnabled && !locked && state === "ready" ? (
            <button type="button" className="om-button om-button-quiet" onClick={() => { startLock(); void lockApi.lock(manifest.id).then(showLock, showLock); }} title={copy("Lock now", "立即上锁", "今すぐロック")}>
              <Lock size={14} aria-hidden="true" /><span className={styles.hideNarrow}>{copy("Lock", "上锁", "ロック")}</span>
            </button>
          ) : null}
          <button type="button" className="om-button om-button-quiet" onClick={() => go("/extensions?tab=installed")} title={copy("Manage extensions", "管理扩展", "拡張機能を管理")}>
            <Settings2 size={14} aria-hidden="true" /><span className={styles.hideNarrow}>{copy("Manage", "管理", "管理")}</span>
          </button>
        </>} />
      <div className={`om-main-scroll ${styles.page}`}>
      {state !== "ready" ? (
        <div className={styles.banner}>
          <p>{state === "disabled" ? copy("This extension is turned off.", "这个扩展已关闭。", "この拡張機能はオフになっています。") : copy("This update asks for new permissions. Review them in the Store to keep using it.", "此次更新需要新权限。请在商店中查看并同意后继续使用。", "この更新では新しい権限が必要です。引き続き使うにはストアで確認してください。")}</p>
          <button type="button" className="om-button" onClick={() => go("/extensions?tab=installed")}>{copy("Manage", "管理", "管理")}</button>
        </div>
      ) : locked ? (
        <LockScreen extensionId={manifest.id} name={text(manifest.name, locale)} copy={copy} onUnlocked={() => { locking.current = false; setLocked(false); load(); }} />
      ) : (
        <>
          <WalkthroughOffer tour={tour} locale={locale} />
          <WalkthroughPlayer tour={tour} locale={locale} view={viewId} selectView={selectView} />
          {manual && <div className={styles.banner}>
            <p>{copy("Chat access is off. You can still add and edit records.", "聊天访问已关闭，仍可手动添加和编辑记录。", "チャットでの読み取りはオフです。手動で記録を追加・編集できます。")}</p>
            <button type="button" className="om-button" onClick={() => go(`/extensions?tab=installed&manage=${manifest.id}`)}>{copy("Manage access", "管理权限", "権限を管理")}</button>
          </div>}
          {shown?.nutrition ? null : training}
          {view?.missing.length && !view.nutrition ? view.missing.slice(0, id === NUTRITION ? 1 : undefined).map((m) => {
            const tool = manifest.tools.find((t) => t.name === m.tool);
            const input = tool?.kind === "compute" ? tool.input : undefined;
            const target = input ? formView(input) : undefined;
            const fields = input ? m.fields.map((f) => text(manifest.collections.find((c) => c.id === input)?.fields.find((x) => x.name === f)?.label, locale) || f) : m.fields;
            return (
              <div key={m.tool} className={styles.banner}>
                <p>{id === NUTRITION && viewId !== "goals" ? copy("Log meals now or add a profile for personalized targets.", "可直接记录饮食，或填写个人资料以获取目标。", "食事の記録を始められます。目標にはプロフィールを設定してください。") : copy(`Targets need: ${fields.join(", ")}.`, `计算目标还需要：${fields.join("、")}。`, `目標の計算に必要な項目：${fields.join("、")}。`)}</p>
                {target && target.id !== viewId ? <button type="button" className="om-button om-button-primary" onClick={() => selectView(target.id)}>{copy("Fill in your profile", "填写资料", "プロフィールを入力")}</button> : null}
              </div>
            );
          }) : null}
          {periods === "months" ? (
            <div className={styles.periodSwitch} role="group" aria-label={copy("Period", "时间段", "期間")}>
              {(["month", "last_month"] as const).map((p) => (
                <button key={p} type="button" aria-pressed={month === p} onClick={() => { if (month !== p) { setMonth(p); setView(null); } }}>
                  {p === "month" ? copy("This month", "本月", "今月") : copy("Last month", "上月", "先月")}
                </button>
              ))}
              <span className={styles.muted}>{copy(p_note(period, "en"), p_note(period, "zh"), p_note(period, "ja"))}</span>
            </div>
          ) : periods ? (
            <div className={styles.periodSwitch} role="group" aria-label={copy("Period", "时间段", "期間")}>
              {([7, 30] as const).map((p) => (
                <button key={p} type="button" aria-pressed={days === p} onClick={() => { if (days !== p) { setDays(p); setView(null); } }}>
                  {p === 7 ? copy("Last 7 days", "近 7 天", "過去7日") : copy("Last 30 days", "近 30 天", "過去30日")}
                </button>
              ))}
              <span className={styles.muted}>{copy(p_note(period, "en"), p_note(period, "zh"), p_note(period, "ja"))}</span>
            </div>
          ) : null}
          {failed ? <div className={styles.banner} role="alert"><p>{copy("This view could not load. Try again in a moment.", "视图加载失败，请稍后再试。", "表示を読み込めませんでした。しばらくしてからもう一度お試しください。")}</p><button type="button" className="om-button om-button-secondary" onClick={() => void load()}>{copy("Try again", "重试", "再試行")}</button></div> : null}
          {shown?.nutrition ? <><NutritionView data={shown.nutrition} at={at} saves={saves} failed={failed} blocks={visible(shown.blocks)} manifest={manifest} locale={locale} copy={copy} reload={load} openDay={openDay} selectView={selectView} />{training}</>
            : view && view.view === viewId ? <div className={styles.blocks}><Blocks key={viewId === "bills" ? viewId : loads} blocks={visible(view.blocks)} ctx={{ manifest, locale, copy, reload: load, setAt, open: selectView }} /></div>
            : !failed ? <p className={styles.muted}>{copy("Loading…", "加载中…", "読み込み中…")}</p> : null}
        </>
      )}
      </div>
    </div>
  );
}
