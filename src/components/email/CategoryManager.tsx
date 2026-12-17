"use client";
import { useInputsChanged, useBrowserState } from "@/lib/use-render-inputs";
import { useProductTransport } from "@/lib/product-transport/context";
import { AiFeatureNotice, useAiCapabilities } from "../manager-workspace/AiFeatureNotice";
import { plainRuleDescription, mathematicalRuleDescription } from "./rule-presentation";
import { similarEmailRuleDraft } from "@/lib/email-similar-routing";
import { isExcludableMailStatus } from "@/lib/mail-status-exclusions";
import { useRulePreview } from "./useRulePreview";
import { RulePreviewResults } from "./RulePreviewResults";
import type { TriageRuleSetPreviewStatus } from "@/lib/api/email-triage-rules";
import { emptyCategoryConditionGroups, filledConditionGroups } from "./category-conditions";
import { AlertTriangle, Archive, ChevronRight, FolderPlus, Inbox, Loader, Plus, RotateCcw, Save, Trash2, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { usePathname, useSearchParams as useNextSearchParams } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useCategoryManagerCache } from "./category-manager-cache";
import { useMailAccounts } from "./use-mail-accounts";
import type { EmailLabelIntentConditionType, EmailLabelPolicyVersionSummary, EmailLabelSummary, EmailTriageRuleConditionGroup, EmailTriageRuleMatchType, EmailTriageRuleProposal, EmailTriageRuleSet, EmailTriageRuleSummary, EmailTriageRuleTarget, MailStatus } from "@/lib/types";
import { ConfirmDialog } from "@/components/primitives/ConfirmDialog";
import { NestedBackButton } from "@/components/primitives/NestedBack";
import { navigateClient, useClientPathname, useClientSearchParams } from "@/lib/client-navigation";
import { categoryInterpretationClientState, useCategoryInterpretationLifecycle, type CategoryInterpretationPreviewMessage, type DirectCategoryPolicy } from "@/lib/client/category-interpretation-lifecycle";
import { ApiError } from "@/lib/api/client";
import { EmailLabelRefinementPanel } from "./EmailLabelRefinementPanel";
import { EmailLabelRecentReview } from "./EmailLabelRecentReview";
type CategoryManagerProps = {
  variant: "sheet" | "page";
  open?: boolean;
  onClose?: () => void;
  returnFocusRef?: RefObject<HTMLElement | null>;
};
type RuleDraft = {
  groups: EmailTriageRuleConditionGroup[];
  target: EmailTriageRuleTarget;
  scopeLabelId?: string;
  originalIntent?: string;
  rememberedWorkflowView?: MailStatus;
};
type ManagedRule = {
  id: string;
  storage: "set" | "legacy";
  groups: EmailTriageRuleConditionGroup[];
  target: EmailTriageRuleTarget;
  scopeLabelId?: string;
  originalIntent?: string;
  enabled: boolean;
  matchCount: number;
  conflictRuleIds?: string[];
  isEffective?: boolean;
};
type ApplyingRule = {
  id: string;
  storage: ManagedRule["storage"];
};
type RecentProgress = {
  total: number;
  pending: number;
  running: number;
  succeeded: number;
  failed: number;
  deadLetter: number;
};
type PendingCreateExit = "back" | "close" | "history" | null;
type CreationMode = "describe" | "conditions" | "manual";
const matchTypeLabels: Record<EmailTriageRuleMatchType, string> = {
  exact_sender: "Sender is",
  authenticated_sender: "Authenticated sender is",
  authenticated_domain: "Authenticated domain is",
  list_id: "Mailing list is",
  subject_contains: "Subject contains",
  semantic_matches: "Meaning matches",
  text_contains: "Email text contains",
  sender_domain: "Sender domain is",
  recipient: "Sent to",
  account: "Received in account",
  sender_name_contains: "Sender name contains",
  has_attachment: "Has an attachment",
  notification_pattern: "Routine notification pattern"
};
/** Account ids map to addresses so an "account" condition reads as the mailbox, not its id. */
const AccountNamesContext = createContext<Record<string, string>>({});
type RuleCondition = EmailTriageRuleConditionGroup["conditions"][number];
function conditionDisplayValue(condition: RuleCondition, accountNames: Record<string, string>) {
  if (condition.matchType === "account") return accountNames[condition.matchValue] ?? condition.matchValue;
  if (condition.matchType === "has_attachment") return "";
  return condition.matchValue;
}
const destructiveMailStatuses = new Set<MailStatus>(["done", "spam", "trash"]);
const CATEGORY_MANAGER_CACHE_TTL_MS = 30_000;
const CLARIFICATION_ANSWER_MARKER = "\n\nClarification answer: ";
const copy: never = null as never;
export function CategoryManager({ variant, open = true, onClose, returnFocusRef }: CategoryManagerProps) {
  const { mailTriageRules, mailLabels } = useProductTransport();
  const cache = useCategoryManagerCache();
  const invalidateCategoryManagerCache = cache.invalidate;
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const ai = useAiCapabilities();
  const locale = useLocale();
  const c = useTranslations("route.email.categoryManager");
  const wfT = useTranslations("route.email.workflowDestinations");
  const statusT = useTranslations("inbox.queues.steps");
  const { accounts: mailAccounts } = useMailAccounts(open);
  const accountNames = useMemo(() => Object.fromEntries(mailAccounts.map((account) => [account.id, account.email])), [mailAccounts]);
  const mailStatusDestinations: Array<{ view: MailStatus; name: string; description: string }> = useMemo(() => [
    { view: "suggestions", name: statusT("suggestions"), description: wfT("suggestions.description") },
    { view: "important", name: statusT("important"), description: wfT("important.description") },
    { view: "fyi", name: statusT("fyi"), description: wfT("fyi.description") },
    { view: "done", name: statusT("done"), description: wfT("done.description") },
    { view: "spam", name: statusT("spam"), description: wfT("spam.description") },
    { view: "trash", name: statusT("trash"), description: wfT("trash.description") }
  ], [statusT, wfT]);
  const pathname = useClientPathname(usePathname()) ?? "/inbox";
  const searchParams = useClientSearchParams(useNextSearchParams());
  const dialogRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  const newCategoryInputRef = useRef<HTMLInputElement>(null);
  const newCategoryTriggerRef = useRef<HTMLButtonElement>(null);
  const createDirtyRef = useRef(false);
  const allowHistoryExitRef = useRef(false);
  const restoreCreateTriggerRef = useRef(false);
  const [cachedLabels] = useBrowserState(null as typeof cache.snapshot | null, () =>
    cache.snapshot && cache.snapshot.expiresAt > Date.now() ? cache.snapshot : null);
  const [labels, setLabels] = useState<EmailLabelSummary[]>(cachedLabels?.labels ?? []);
  const [rules, setRules] = useState<EmailTriageRuleSummary[]>(cachedLabels?.rules ?? []);
  const [ruleSets, setRuleSets] = useState<EmailTriageRuleSet[]>(cachedLabels?.ruleSets ?? []);
  const [loadingLabels, setLoadingLabels] = useState(!cachedLabels?.labels);
  const [loadingRules, setLoadingRules] = useState(!cachedLabels?.rules);
  const [labelError, setLabelError] = useState("");
  const [ruleError, setRuleError] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState("");
  const [newCategoryMatching, setNewCategoryMatching] = useState("");
  const [creationMode, setCreationMode] = useState<CreationMode>("describe");
  const [newCategoryGroups, setNewCategoryGroups] = useState<EmailTriageRuleConditionGroup[]>(emptyCategoryConditionGroups);
  const mode = creationMode === "describe" && !ai?.available ? "conditions" : creationMode;
  const createWithAi = mode === "describe";
  const [createError, setCreateError] = useState("");
  const [createdLabelId, setCreatedLabelId] = useState<string | null>(null);
  const [discardIntent, setDiscardIntent] = useState<PendingCreateExit>(null);
  const [labelDraft, setLabelDraft] = useState<EmailLabelSummary | null>(() => {
    const key = searchParams.get("manageCategory");
    return key?.startsWith("custom:") ? labels.find(label => label.id === key.slice(7)) ?? null : null;
  });
  const [ruleDraft, setRuleDraft] = useState<RuleDraft | null>(null);
  const [draftInitialized, setDraftInitialized] = useState(false);
  const [ruleIntent, setRuleIntent] = useState("");
  const [ruleProposal, setRuleProposal] = useState<EmailTriageRuleProposal | null>(null);
  const [ruleMessage, setRuleMessage] = useState("");
  const [proposingRule, setProposingRule] = useState(false);
  const [lastSavedRule, setLastSavedRule] = useState<ApplyingRule | null>(null);
  const [applyingRule, setApplyingRule] = useState<ApplyingRule | null>(null);
  const [recentProgress, setRecentProgress] = useState<(RecentProgress & ApplyingRule) | null>(null);
  const {
    version: confirmVersion,
    previewMessages: confirmPreview,
    delayed: confirmDelayed,
    stalled: confirmStalled,
    error: interpretationError,
    observe: observeInterpretation,
    adopt: adoptInterpretation,
    startOrReplace: startOrReplaceInterpretation,
    keepChecking: keepCheckingInterpretation,
    reset: resetInterpretation
  } = useCategoryInterpretationLifecycle();

  const requestedCategory = searchParams.get("manageCategory");
  const categoryKey = requestedCategory === "workflow:waiting" ? "workflow:fyi" : requestedCategory;
  const ruleKey = searchParams.get("manageRule");
  const seedMatch = searchParams.get("ruleMatch");
  const seedValue = searchParams.get("ruleValue");
  const seedKeepOut = searchParams.get("ruleMode") === "keep_out";
  const previewController = useRulePreview(JSON.stringify({ open, ruleKey, groups: ruleDraft?.groups, target: ruleDraft?.target, scope: ruleDraft?.scopeLabelId }), c("errorPreviewMatches"));
  const recentPreview = previewController.preview;
  const resetPreview = previewController.reset;
  const isCreating = categoryKey === "new";
  const createDirty = isCreating && Boolean(newCategoryName.trim() || newCategoryMatching.trim() || filledConditionGroups(newCategoryGroups).length > 0);
  const customLabels = useMemo(() => labels.filter((label) => label.kind === "custom" && (label.status !== "proposed" || !label.pendingPolicyVersionId)), [labels]);
  const managedRules = useMemo<ManagedRule[]>(() => {
    const representedLegacyIds = new Set(ruleSets.flatMap((ruleSet) => ruleSet.legacyRuleId ? [ruleSet.legacyRuleId] : []));
    return [
      ...ruleSets.map((ruleSet): ManagedRule => ({
        id: ruleSet.id,
        storage: "set",
        groups: ruleSet.groups,
        target: ruleSet.target,
        scopeLabelId: ruleSet.scopeLabelId,
        originalIntent: ruleSet.originalIntent,
        enabled: ruleSet.enabled,
        matchCount: ruleSet.matchCount
      })),
      ...rules.filter((rule) => !representedLegacyIds.has(rule.id)).map((rule): ManagedRule => ({
        id: rule.id,
        storage: "legacy",
        groups: [{ conditions: [{ matchType: rule.matchType, matchValue: rule.matchValue }] }],
        target: rule.target,
        scopeLabelId: rule.scopeLabelId,
        enabled: rule.enabled,
        matchCount: rule.matchCount,
        conflictRuleIds: rule.conflictRuleIds,
        isEffective: rule.isEffective
      }))
    ];
  }, [ruleSets, rules]);
  const selectedRule = ruleKey && ruleKey !== "new" ? managedRules.find((rule) => rule.id === ruleKey) : undefined;

  const updateUrl = useCallback((updates: Record<string, string | null>, mode: "push" | "replace" = "push") => {
    const params = new URLSearchParams(searchParams.toString());
    if ("manageRule" in updates || "manageCategory" in updates) {
      params.delete("ruleMatch");
      params.delete("ruleValue");
      params.delete("ruleMode");
    }
    for (const [key, value] of Object.entries(updates)) {
      if (value === null) params.delete(key);
      else params.set(key, value);
    }
    const next = params.size > 0 ? pathname + "?" + params.toString() : pathname;
    navigateClient(next, { replace: mode === "replace" });
  }, [pathname, searchParams]);

  const requestClose = useCallback(() => {
    if (createDirtyRef.current || labelDraft?.status === "proposed") {
      setDiscardIntent("close");
      return;
    }
    onClose?.();
  }, [labelDraft, onClose]);

  useEffect(() => {
    onCloseRef.current = requestClose;
  }, [requestClose]);

  useEffect(() => {
    createDirtyRef.current = createDirty;
  }, [createDirty]);

  useEffect(() => {
    if (!isCreating) return;
    const frame = window.requestAnimationFrame(() => newCategoryInputRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [isCreating]);

  useEffect(() => {
    if (categoryKey || !restoreCreateTriggerRef.current) return;
    restoreCreateTriggerRef.current = false;
    const frame = window.requestAnimationFrame(() => newCategoryTriggerRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [categoryKey]);

  useEffect(() => {
    if (!createDirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [createDirty]);

  useEffect(() => {
    if (!createDirty) return;
    const onPopState = () => {
      if (allowHistoryExitRef.current) {
        allowHistoryExitRef.current = false;
        return;
      }
      const nextCategory = new URL(window.location.href).searchParams.get("manageCategory");
      if (nextCategory === "new") return;
      window.addEventListener("popstate", () => setDiscardIntent("history"), { once: true });
      window.history.forward();
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [createDirty]);

  useEffect(() => {
    const legacyRuleTarget = selectedRule?.target.kind === "priority" || selectedRule?.target.kind === "protection";
    const invalidRule = Boolean(
      ruleKey &&
      ruleKey !== "new" &&
      !loadingRules &&
      !ruleError &&
      (!selectedRule || legacyRuleTarget)
    );
    if (!searchParams.has("manageView") && !invalidRule) return;
    updateUrl({
      manageView: null,
      manageRule: invalidRule ? null : ruleKey
    }, "replace");
  }, [loadingRules, ruleError, ruleKey, searchParams, selectedRule, updateUrl]);

  const refresh = useCallback(async () => {
    if (!mounted.current) return;
    const cacheKey = cache.getRequestKey();
    const isCurrent = () => mounted.current && cache.requestKey === cacheKey;
    const cached = cache.snapshot && cache.snapshot.expiresAt > Date.now() ? cache.snapshot : null;
    const labelsRequest = mailLabels.listCategoryManagerLabels(cacheKey, c("loadFailed"))
      .then((labels) => {
        if (!isCurrent()) return;
        cache.snapshot = { ...cache.snapshot, labels, expiresAt: Date.now() + CATEGORY_MANAGER_CACHE_TTL_MS };
        setLabels(labels);
      })
      .catch((error) => {
        if (isCurrent() && !cached?.labels) setLabelError(error instanceof Error ? error.message : c("loadFailed"));
      })
      .finally(() => {
        if (isCurrent()) setLoadingLabels(false);
      });
    const rulesRequest = mailTriageRules.getCategoryManagerConfig(cacheKey, c("countsUnavailable"))
      .then((payload) => {
        if (!isCurrent()) return;
        const rules = payload.rules ?? [];
        const ruleSets = payload.ruleSets ?? [];
        cache.snapshot = { ...cache.snapshot, rules, ruleSets, expiresAt: Date.now() + CATEGORY_MANAGER_CACHE_TTL_MS };
        setRules(rules);
        setRuleSets(ruleSets);
      })
      .catch((error) => {
        if (isCurrent() && !cached?.rules) setRuleError(error instanceof Error ? error.message : c("countsUnavailable"));
      })
      .finally(() => {
        if (isCurrent()) setLoadingRules(false);
      });
    await Promise.all([labelsRequest, rulesRequest]);
  }, [c, cache, mailLabels, mailTriageRules]);

  function load() {
    const cached = cache.snapshot && cache.snapshot.expiresAt > Date.now() ? cache.snapshot : null;
    if (cached?.labels) {
      setLabels(cached.labels);
      setLoadingLabels(false);
    } else {
      setLoadingLabels(true);
    }
    if (cached?.rules && cached.ruleSets) {
      setRules(cached.rules);
      setRuleSets(cached.ruleSets);
      setLoadingRules(false);
    } else {
      setLoadingRules(true);
    }
    setLabelError("");
    setRuleError("");
    return refresh();
  }
  useEffect(() => {
    if (open) void refresh();
  }, [refresh, open]);

  if (useInputsChanged(categoryKey, labels)) {
    const label = categoryKey?.startsWith("custom:") ? labels.find(item => item.id === categoryKey.slice(7)) : null;
    setLabelDraft(label ? { ...label } : null);
  }

  useEffect(() => {
    if (!categoryKey?.startsWith("custom:")) {
      resetInterpretation();
      return;
    }
    const label = labels.find((candidate) => candidate.id === categoryKey.slice("custom:".length));
    if (!label?.pendingPolicyVersionId) {
      resetInterpretation();
      return;
    }
    if (confirmVersion?.id === label.pendingPolicyVersionId) return;
    observeInterpretation(label.id, label.pendingPolicyVersionId);
  }, [categoryKey, confirmVersion?.id, labels, observeInterpretation, resetInterpretation]);

  if (useInputsChanged(interpretationError) && interpretationError) setStatus(interpretationError);

  if (useInputsChanged(categoryKey, customLabels, managedRules, ruleKey, selectedRule, seedMatch, seedValue, seedKeepOut) || !draftInitialized) {
    if (!draftInitialized) setDraftInitialized(true);
    const seed = ruleKey === "new" ? similarEmailRuleDraft(seedMatch, seedValue, categoryKey?.replace(/^workflow:/, "") ?? null, { keepOut: seedKeepOut }) : null;
    const nextRuleDraft = seed ?? ruleDraftFor(ruleKey, categoryKey, managedRules, customLabels);
    setRuleDraft(nextRuleDraft);
    if (seed) {
      setRuleProposal(seed);
      setRuleIntent("");
      setRuleMessage("");
    } else if (!ruleKey || (selectedRule && nextRuleDraft)) {
      setRuleIntent("");
      setRuleProposal(null);
      setRuleMessage("");
      if (!ruleKey) setLastSavedRule(null);
    } else if (ruleKey === "new") {
      setRuleMessage("");
    }
  }

  useEffect(() => {
    if (!open || variant !== "sheet") return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const dialog = dialogRef.current;
    const returnFocus = returnFocusRef?.current;
    const focusable = dialog?.querySelector<HTMLElement>("button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])");
    focusable?.focus();
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current?.();
        return;
      }
      if (event.key !== "Tab" || !dialog) return;
      const items = Array.from(dialog.querySelectorAll<HTMLElement>("button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [href]"));
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKeyDown);
      returnFocus?.focus();
    };
  }, [open, returnFocusRef, variant]);

  useEffect(() => {
    if (!applyingRule) return;
    let cancelled = false;
    let timer: number | undefined;
    const poll = async () => {
      const collection = applyingRule.storage === "set" ? "triage-rule-sets" : "triage-rules";
      const progress = await mailTriageRules.getTriageRuleApplyProgress(collection, applyingRule.id);
      if (cancelled || !progress) return;
      setRecentProgress({ ...progress, id: applyingRule.id, storage: applyingRule.storage });
      if (progress.pending + progress.running + progress.failed > 0) {
        timer = window.setTimeout(() => void poll(), 1500);
      } else {
        setApplyingRule(null);
      }
    };
    void poll();
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [applyingRule, mailTriageRules]);

  if (!open) return null;

  function rulesForTarget(target: EmailTriageRuleTarget) {
    return managedRules.filter((rule) => target.kind === "category" ? belongsToCategory(rule, target.labelId) : sameTarget(rule.target, target) || (target.kind === "workflow" && sameTarget(rule.target, switchRuleMode(target))));
  }

  function ruleCounts(target: EmailTriageRuleTarget) {
    const matching = rulesForTarget(target);
    return { enabled: matching.filter((rule) => rule.enabled).length, total: matching.length };
  }

  function openCategory(key: string) {
    setCreatedLabelId(null);
    const label = key.startsWith("custom:") ? labels.find((candidate) => candidate.id === key.slice("custom:".length)) : undefined;
    setLabelDraft(label ? { ...label } : null);
    setRuleDraft(null);
    updateUrl({ manageCategory: key, manageRule: null, manageView: null });
  }

  function startCreateCategory() {
    setCreationMode("describe");
    setStatus("");
    setCreateError("");
    setCreatedLabelId(null);
    restoreCreateTriggerRef.current = true;
    updateUrl({ manageCategory: "new", manageRule: null, manageView: null });
  }

  function openRule(ruleId: string, key = categoryKey) {
    setRuleDraft(ruleDraftFor(ruleId, key, managedRules, customLabels));
    setRuleIntent("");
    setRuleProposal(null);
    setRuleMessage("");
    resetPreview();
    setLastSavedRule(null);
    updateUrl({ manageCategory: key ?? null, manageRule: ruleId, manageView: null });
  }

  function completeBack(allowGuard = false) {
    if (allowGuard) allowHistoryExitRef.current = true;
    window.history.back();
  }

  function backToParent() {
    if (ruleKey) {
      updateUrl({ manageRule: null, manageView: null });
      return;
    }
    if (categoryKey) {
      updateUrl({ manageCategory: null, manageRule: null, manageView: null });
    }
  }

  function goBack() {
    if (createDirtyRef.current || labelDraft?.status === "proposed") {
      setDiscardIntent("back");
      return;
    }
    if (isCreating) restoreCreateTriggerRef.current = true;
    backToParent();
  }
  async function confirmDiscard() {
    const intent = discardIntent;
    const proposed = labelDraft?.status === "proposed" ? labelDraft : null;
    setDiscardIntent(null);
    setNewCategoryName("");
    setNewCategoryMatching("");
    setNewCategoryGroups(emptyCategoryConditionGroups());
    setCreateError("");
    if (proposed && !await discardProposed(proposed)) return;
    if (intent === "close") {
      onClose?.();
      return;
    }
    restoreCreateTriggerRef.current = true;
    if (intent === "back") {
      backToParent();
      return;
    }
    completeBack(true);
  }

  async function startInterpretation(
    labelId: string,
    definition: string,
    expectedPendingVersionId: string | null,
    counterexamples?: string,
    directPolicy?: DirectCategoryPolicy
  ) {
    const version = await startOrReplaceInterpretation({
      labelId,
      definition,
      counterexamples,
      expectedPendingVersionId,
      ...(directPolicy ? { directPolicy } : {})
    });
    setLabels((current) => current.map((candidate) => candidate.id === labelId
      ? { ...candidate, pendingPolicyVersionId: version.id, pendingPolicy: version }
      : candidate));
    setLabelDraft((current) => current?.id === labelId
      ? { ...current, pendingPolicyVersionId: version.id, pendingPolicy: version }
      : current);
    setStatus("");
    return version;
  }

  async function activateInterpretation(label: EmailLabelSummary, versionId: string) {
    setBusy(true);
    setStatus("");
    try {
      const proposed = label.status === "proposed";
      const payload = proposed
        ? await mailLabels.approveEmailLabelProposal(label.id, { policyVersionId: versionId }, c("errorActivate"))
        : await mailLabels.activateEmailLabelPolicy(label.id, versionId, c("errorActivate"));
      if (!payload.label) throw new Error(c("errorActivate"));
      invalidateCategoryManagerCache();
      setLabels((current) => current.map((candidate) => candidate.id === payload.label?.id ? payload.label as EmailLabelSummary : candidate));
      setLabelDraft(payload.label);
      setCreatedLabelId(proposed ? payload.label.id : null);
      resetInterpretation();
      setStatus(c("saved"));
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  async function cancelPendingInterpretation(label: EmailLabelSummary, keepPendingDefinition: boolean) {
    const versionId = confirmVersion?.id ?? label.pendingPolicyVersionId;
    if (!versionId) return false;
    setBusy(true);
    setStatus("");
    try {
      const payload = await mailLabels.deleteEmailLabelPolicyVersion(label.id, versionId, c("errorCancelInterpretation"));
      if (!payload.label) throw new Error(c("errorCancelInterpretation"));
      const next = keepPendingDefinition
        ? {
            ...payload.label,
            description: confirmVersion?.definition ?? label.description,
            routingInstructions: confirmVersion?.definition ?? label.routingInstructions,
            counterexamples: confirmVersion?.counterexamples ?? label.counterexamples
          }
        : payload.label;
      invalidateCategoryManagerCache();
      setLabels((current) => current.map((candidate) => candidate.id === payload.label?.id ? payload.label as EmailLabelSummary : candidate));
      setLabelDraft(next);
      resetInterpretation();
      return true;
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function discardProposed(label: EmailLabelSummary): Promise<boolean> {
    setBusy(true);
    setStatus("");
    try {
      const payload = await mailLabels.deleteEmailLabelPermanently(label.id, c("errorDiscardDraft"));
      if (!payload.label) throw new Error(c("errorDiscardDraft"));
      invalidateCategoryManagerCache();
      setLabels((current) => current.filter((candidate) => candidate.id !== label.id));
      resetInterpretation();
      setStatus("");
      return true;
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function createCategory(asWritten = false) {
    if (!newCategoryName.trim() || (createWithAi && !newCategoryMatching.trim())) return;
    setBusy(true);
    setStatus("");
    setCreateError("");
    try {
      const payload = await mailLabels.createEmailLabel(
        {
          name: newCategoryName,
          description: createWithAi ? newCategoryMatching : "",
          routingInstructions: createWithAi ? newCategoryMatching : "",
          status: createWithAi ? "proposed" : "active", ...(createWithAi ? {} : { applicationMode: "manual" as const })
        },
        c("errorCreateCategory")
      );
      if (!payload.label) throw new Error(c("errorCreateCategory"));
      invalidateCategoryManagerCache();
      const created = payload.label as EmailLabelSummary;
      setLabels((current) => [created, ...current]);
      setLabelDraft(created);
      const conditionGroups = mode === "conditions" ? filledConditionGroups(newCategoryGroups) : [];
      setNewCategoryName("");
      setNewCategoryMatching("");
      setNewCategoryGroups(emptyCategoryConditionGroups());
      setCreatedLabelId(null);
      updateUrl({ manageCategory: `custom:${created.id}`, manageRule: null, manageView: null }, "replace");
      if (createWithAi) {
        const definition = newCategoryMatching.trim();
        await startInterpretation(
          created.id, definition, null, undefined,
          asWritten ? { kind: "semantic", value: definition } : undefined
        ).catch(error => setStatus(error instanceof Error ? error.message : String(error)));
      }
      if (conditionGroups.length > 0) await saveCategoryConditions(created.id, conditionGroups);
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  /** Saves a no-AI category's conditions as a rule that adds mail to it, then sorts recent mail with that rule. */
  async function saveCategoryConditions(labelId: string, groups: EmailTriageRuleConditionGroup[]) {
    try {
      const payload = await mailTriageRules.saveTriageRuleSet({ groups, target: { kind: "category", labelId } }, undefined, c("errorSaveRule"));
      if (!payload.ruleSet) throw new Error(c("errorSaveRule"));
      const savedRuleSet = payload.ruleSet;
      invalidateCategoryManagerCache();
      setRuleSets((current) => [savedRuleSet, ...current.filter((rule) => rule.id !== savedRuleSet.id)]);
      const applied = await mailTriageRules.applyTriageRuleToRecent("triage-rule-sets", savedRuleSet.id, c("errorQueueRecent"));
      setLastSavedRule({ id: savedRuleSet.id, storage: "set" });
      if (applied.result) {
        setStatus(c("queued", { count: applied.result.enqueued }));
        setRecentProgress(null);
        setApplyingRule({ id: savedRuleSet.id, storage: "set" });
      }
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    }
  }

  async function saveCategory() {
    if (!labelDraft) return;
    setBusy(true);
    setStatus("");
    try {
      const matching = labelDraft.routingInstructions.trim() || labelDraft.description.trim();
      const payload = await mailLabels.patchEmailLabel(
        labelDraft.id,
        {
          name: labelDraft.name,
          description: matching,
          routingInstructions: matching,
          counterexamples: labelDraft.counterexamples,
          expectedPendingVersionId: labelDraft.pendingPolicyVersionId ?? null,
          ...(!ai?.available || labelDraft.applicationMode === "manual" ? { interpret: false } : {})
        },
        c("errorSaveCategory")
      );
      if (!payload.label) throw new Error(c("errorSaveCategory"));
      invalidateCategoryManagerCache();
      setLabels((current) => current.map((label) => label.id === payload.label?.id ? payload.label as EmailLabelSummary : label));
      setLabelDraft(payload.label);
      if (payload.pendingVersion) {
        adoptInterpretation(labelDraft.id, payload.pendingVersion);
      }
      setStatus(payload.pendingVersion
        ? labelDraft.status === "active" ? c("confirmReplacementHint") : c("confirmHint")
        : c("saved"));
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  async function archiveOrRestoreCategory(label: EmailLabelSummary) {
    const restoring = label.status === "archived";
    if (!restoring && !window.confirm(c("archiveConfirm"))) return;
    setBusy(true);
    setStatus("");
    try {
      const payload = restoring
        ? await mailLabels.patchEmailLabel(label.id, { status: "active" }, c("errorUpdateCategory"))
        : await mailLabels.deleteEmailLabel(label.id, c("errorUpdateCategory"));
      if (!payload.label) throw new Error(c("errorUpdateCategory"));
      invalidateCategoryManagerCache();
      setLabels((current) => current.map((candidate) => candidate.id === payload.label?.id ? payload.label as EmailLabelSummary : candidate));
      if (!restoring) {
        setRules((current) => current.map((rule) => (
          (rule.target.kind === "category" && rule.target.labelId === label.id) || rule.scopeLabelId === label.id ? { ...rule, enabled: false } : rule
        )));
        setRuleSets((current) => current.map((rule) => (
          (rule.target.kind === "category" && rule.target.labelId === label.id) || rule.scopeLabelId === label.id ? { ...rule, enabled: false } : rule
        )));
      }
      setStatus(restoring ? c("saved") : c("archived"));
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  async function deleteCategory(label: EmailLabelSummary) {
    if (!window.confirm(c("deleteConfirmation"))) return;
    setBusy(true);
    setStatus("");
    try {
      await mailLabels.deleteEmailLabelPermanently(label.id, c("errorDeleteCategory"));
      invalidateCategoryManagerCache();
      setLabels((current) => current.filter((candidate) => candidate.id !== label.id));
      setLabelDraft(null);
      updateUrl({ manageCategory: null, manageRule: null, manageView: null }, "replace");
      setStatus(c("categoryDeleted"));
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  async function approveCategory(label: EmailLabelSummary) {
    setBusy(true);
    setStatus("");
    try {
      const payload = await mailLabels.approveEmailLabelProposal(label.id, {}, c("errorApproveProposal"));
      if (!payload.label) throw new Error(c("errorApproveProposal"));
      invalidateCategoryManagerCache();
      setLabels((current) => current.map((candidate) => candidate.id === label.id ? payload.label as EmailLabelSummary : candidate));
      setLabelDraft(payload.label);
      setStatus(c("categoryApproved"));
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  async function saveRule() {
    if (!ruleDraft) return false;
    const groups = ruleDraft.groups.map((group) => ({
      conditions: group.conditions.map((condition) => ({ ...condition, matchValue: condition.matchValue.trim() }))
    }));
    if (groups.some((group) => group.conditions.some((condition) => !condition.matchValue))) return false;
    const destructiveTarget = destructiveMailStatuses.has(movedToStatus(ruleDraft.target));
    if (destructiveTarget && !window.confirm(`${c("destructive")}\n\nSave this rule?`)) return false;
    setBusy(true);
    setStatus("");
    setRuleMessage("");
    try {
      const editingSet = selectedRule?.storage === "set";
      const payload = await mailTriageRules.saveTriageRuleSet(
        {
          groups,
          target: ruleDraft.target,
          originalIntent: ruleDraft.originalIntent ?? ruleProposal?.originalIntent ?? undefined,
          ...(ruleDraft.scopeLabelId ? { scopeLabelId: ruleDraft.scopeLabelId } : {}),
          ...(editingSet ? { enabled: selectedRule.enabled } : {})
        },
        editingSet ? selectedRule.id : undefined,
        c("errorSaveRule")
      );
      if (!payload.ruleSet) throw new Error(c("errorSaveRule"));
      invalidateCategoryManagerCache();
      const savedRuleSet = payload.ruleSet;
      setRuleSets((current) => [savedRuleSet, ...current.filter((rule) => rule.id !== savedRuleSet.id)]);
      if (selectedRule?.storage === "legacy") {
        await mailTriageRules.deleteLegacyTriageRule(selectedRule.id, c("errorLegacyRetire"));
        setRules((current) => current.filter((rule) => rule.id !== selectedRule.id));
      }
      setLastSavedRule({ id: savedRuleSet.id, storage: "set" });
      setStatus(c("saved"));
      setRuleProposal(null);
      if (!editingSet) updateUrl({ manageRule: savedRuleSet.id }, "replace");
      return true;
    } catch (error) {
      setRuleMessage(error instanceof Error ? error.message : String(error));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function proposeRule() {
    if (!ruleDraft || !ruleIntent.trim()) return;
    setProposingRule(true);
    setStatus("");
    setRuleMessage("");
    try {
      const payload = await mailTriageRules.proposeTriageRule(
        {
          instruction: ruleIntent,
          clientRequestId: crypto.randomUUID(),
          target: ruleDraft.target,
          ...(ruleDraft.scopeLabelId ? { scopeLabelId: ruleDraft.scopeLabelId } : {}),
          ...(ruleProposal ? { currentProposal: { ...ruleProposal, groups: ruleDraft.groups, target: ruleDraft.target } } : {})
        },
        c("proposeFailed")
      );
      const proposal = payload.proposal;
      if (!proposal) throw new Error(payload.clarification ?? c("proposeFailedHint"));
      const proposalError = validateRuleProposal(proposal);
      if (proposalError) throw new Error(`${proposalError}. ${c("proposeFailedHint")}`);
      if (proposal.clarification || !proposal.groups?.length) {
        setRuleMessage(proposal.clarification ?? c("proposeFailedHint"));
        return;
      }
      setRuleProposal({ ...proposal, target: ruleDraft.target });
      setRuleDraft({ ...ruleDraft, groups: proposal.groups, originalIntent: proposal.originalIntent });
      setRuleIntent("");
      resetPreview();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setRuleMessage(c("proposeRuntimeError", { message }));
    } finally {
      setProposingRule(false);
    }
  }

  async function toggleRule(rule: ManagedRule) {
    const collection = rule.storage === "set" ? "triage-rule-sets" : "triage-rules";
    let payload: { rule?: EmailTriageRuleSummary; ruleSet?: EmailTriageRuleSet };
    try {
      payload = await mailTriageRules.patchTriageRule(collection, rule.id, { enabled: !rule.enabled }, c("errorUpdateRule"));
    } catch (error) {
      if (error instanceof ApiError) {
        setStatus(error.message);
        return;
      }
      throw error;
    }
    const updated = rule.storage === "set" ? payload.ruleSet : payload.rule;
    if (!updated) {
      setStatus(c("errorUpdateRule"));
      return;
    }
    if (rule.storage === "set") setRuleSets((current) => current.map((candidate) => candidate.id === rule.id ? { ...updated as EmailTriageRuleSet, groups: candidate.groups } : candidate));
    else setRules((current) => current.map((candidate) => candidate.id === rule.id ? updated as EmailTriageRuleSummary : candidate));
    invalidateCategoryManagerCache();
  }

  async function deleteRule(rule: ManagedRule) {
    if (!window.confirm(c("deleteRuleConfirm"))) return;
    const collection = rule.storage === "set" ? "triage-rule-sets" : "triage-rules";
    try {
      await mailTriageRules.deleteTriageRule(collection, rule.id, c("errorDeleteRule"));
    } catch (error) {
      if (error instanceof ApiError) {
        setStatus(error.message);
        return;
      }
      throw error;
    }
    if (rule.storage === "set") setRuleSets((current) => current.filter((candidate) => candidate.id !== rule.id));
    else setRules((current) => current.filter((candidate) => candidate.id !== rule.id));
    invalidateCategoryManagerCache();
    goBack();
  }

  async function previewRecent() {
    if (!ruleDraft || ruleDraft.groups.some(group => group.conditions.some(condition => !condition.matchValue.trim()))) return;
    if (recentPreview && (recentPreview.status === "pending" || recentPreview.status === "running")) { previewController.resume(); return; }
    await previewController.start({ groups: ruleDraft.groups, target: ruleDraft.target, ...(ruleDraft.scopeLabelId ? { scopeLabelId: ruleDraft.scopeLabelId } : {}) });
  }

  async function applyRecent() {
    const rule = lastSavedRule ?? (selectedRule ? { id: selectedRule.id, storage: selectedRule.storage } : null);
    if (!rule) return;
    setBusy(true);
    try {
      const collection = rule.storage === "set" ? "triage-rule-sets" : "triage-rules";
      const payload = await mailTriageRules.applyTriageRuleToRecent(collection, rule.id, c("errorQueueRecent"));
      if (!payload.result) throw new Error(c("errorQueueRecent"));
      setStatus(payload.result.enqueued === 0 && payload.result.matched > 0 ? c("recentAlreadyQueued") : c("queued", { count: payload.result.enqueued }));
      setRecentProgress(null);
      setApplyingRule(rule);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  const body = loadingLabels ? (
    <CategoryManagerSkeleton label={c("loading")} />
  ) : labelError ? (
    <div className="om-category-manager-state" role="alert">
      <AlertTriangle size={22} />
      <p>{labelError}</p>
      <button type="button" className="om-button om-button-secondary" onClick={() => void load()}>{c("retry")}</button>
    </div>
  ) : isCreating ? (
    <CategoryCreate
      copy={c}
      name={newCategoryName}
      matching={newCategoryMatching}
      mode={mode}
      onMode={setCreationMode}
      groups={newCategoryGroups}
      onGroups={setNewCategoryGroups}
      error={createError}
      busy={busy}
      nameRef={newCategoryInputRef}
      onName={setNewCategoryName}
      onMatching={setNewCategoryMatching}
      onCancel={goBack}
      onCreate={(asWritten) => void createCategory(asWritten)}
    />
  ) : ruleKey && ruleDraft ? (
    <RuleDetail
      key={ruleKey}
      copy={c}
      draft={ruleDraft}
      editingRule={selectedRule}
      labels={customLabels.filter((label) => label.status === "active")}
      preview={recentPreview}
      previewLoading={previewController.loading}
      previewPaused={previewController.paused}
      previewError={previewController.error}
      recentProgress={selectedRule && recentProgress?.id === selectedRule.id && recentProgress.storage === selectedRule.storage ? recentProgress : null}
      busy={busy}
      intent={ruleIntent}
      message={ruleMessage}
      proposal={ruleProposal}
      proposing={proposingRule}
      mailStatusDestinations={mailStatusDestinations}
      onIntent={setRuleIntent}
      onPropose={() => void proposeRule()}
      onDraft={(nextDraft) => {
        setRuleDraft(nextDraft);
        setRuleMessage("");
        if (ruleProposal) setRuleProposal({ ...ruleProposal, groups: nextDraft.groups, target: nextDraft.target });
        resetPreview();
      }}
      onPreview={() => void previewRecent()}
      onSave={saveRule}
      onCancelEdit={() => {
        if (!selectedRule && !ruleProposal) { goBack(); return; }
        setRuleDraft(ruleDraftFor(ruleKey, categoryKey, managedRules, customLabels));
        setRuleProposal(null); setRuleIntent(""); resetPreview();
      }}
      onApplyRecent={() => void applyRecent()}
      onToggle={selectedRule ? () => void toggleRule(selectedRule) : undefined}
      onDelete={selectedRule ? () => void deleteRule(selectedRule) : undefined}
    />
  ) : categoryKey && labelDraft?.kind === "custom" && (confirmVersion || labelDraft.pendingPolicyVersionId) ? (
    <CategoryConfirm
      copy={c}
      label={labelDraft}
      version={confirmVersion}
      previewMessages={confirmPreview}
      busy={busy}
      onActivate={(versionId) => void activateInterpretation(labelDraft, versionId)}
      delayed={confirmDelayed}
      stalled={confirmStalled}
      onKeepChecking={keepCheckingInterpretation}
      onDirectPolicy={(directPolicy) => {
        const expected = confirmVersion?.id ?? labelDraft.pendingPolicyVersionId;
        if (!expected) return;
        void startInterpretation(
          labelDraft.id,
          confirmVersion?.definition || labelDraft.routingInstructions || labelDraft.description,
          expected,
          confirmVersion?.counterexamples ?? labelDraft.counterexamples,
          directPolicy
        ).catch((error) => setStatus(error instanceof Error ? error.message : String(error)));
      }}
      onClarify={(answer) => {
        const definition = (confirmVersion?.definition || labelDraft.routingInstructions || labelDraft.description) + CLARIFICATION_ANSWER_MARKER + answer;
        const expected = confirmVersion?.id ?? labelDraft.pendingPolicyVersionId;
        if (!expected) return;
        void startInterpretation(labelDraft.id, definition, expected, confirmVersion?.counterexamples ?? labelDraft.counterexamples)
          .catch((error) => setStatus(error instanceof Error ? error.message : String(error)));
      }}
      onRetry={() => {
        const expected = confirmVersion?.id ?? labelDraft.pendingPolicyVersionId;
        if (!expected) return;
        void startInterpretation(
          labelDraft.id,
          confirmVersion?.definition || labelDraft.routingInstructions || labelDraft.description,
          expected,
          confirmVersion?.counterexamples ?? labelDraft.counterexamples
        ).catch((error) => setStatus(error instanceof Error ? error.message : String(error)));
      }}
      onEdit={() => {
        void (async () => {
          if (labelDraft.status === "proposed") {
            setCreationMode("describe");
            setNewCategoryName(labelDraft.name);
            setNewCategoryMatching(confirmVersion?.definition || labelDraft.routingInstructions || labelDraft.description);
            if (await discardProposed(labelDraft)) updateUrl({ manageCategory: "new", manageRule: null, manageView: null });
            return;
          }
          await cancelPendingInterpretation(labelDraft, true);
        })();
      }}
      onCancel={() => {
        void (async () => {
          if (labelDraft.status === "proposed") {
            if (await discardProposed(labelDraft)) backToParent();
            return;
          }
          await cancelPendingInterpretation(labelDraft, false);
        })();
      }}
    />
  ) : categoryKey ? (
    <CategoryDetail
      categoryKey={categoryKey}
      copy={c}
      labelDraft={labelDraft}
      busy={busy}
      mailStatusDestinations={mailStatusDestinations}
      onLabelDraft={setLabelDraft}
      onSave={() => void saveCategory()}
      onRefinementApproved={() => void load()}
      onArchiveRestore={(label) => void archiveOrRestoreCategory(label)}
      onDelete={(label) => void deleteCategory(label)}
      onApprove={(label) => void approveCategory(label)}
      labels={labels}
      rules={rulesForTarget(targetFromCategoryKey(categoryKey, customLabels))}
      onAddRule={() => openRule("new")}
      onOpenRule={(rule) => openRule(rule.id)}
      postCreate={createdLabelId === labelDraft?.id}
      onPostCreateDismiss={() => setCreatedLabelId(null)}
    />
  ) : (
    <CategoryList
      copy={c}
      customLabels={customLabels}
      loadingRules={loadingRules}
      ruleError={ruleError}
      ruleCounts={ruleCounts}
      mailStatusDestinations={mailStatusDestinations}
      newCategoryTriggerRef={newCategoryTriggerRef}
      onCreateCategory={startCreateCategory}
      onOpenCategory={openCategory}
    />
  );

  const hasBack = Boolean(ruleKey || categoryKey);
  const title = ruleKey ? c("rule") : isCreating ? c("newCategory") : categoryKey ? categoryName(categoryKey, customLabels, mailStatusDestinations, c("categoryFallback")) : c("title");
  const detailHeader = hasBack;
  const panel = (
    <div
      ref={dialogRef}
      className={variant === "sheet" ? "om-sheet om-category-manager" : "om-category-manager-page"}
      role={variant === "sheet" ? "dialog" : "region"}
      aria-modal={variant === "sheet" ? true : undefined}
      aria-labelledby="category-manager-title"
    >
      <header className={"om-sheet-header om-category-manager-header" + (detailHeader ? " om-category-manager-detail-header" : "")}>
        {detailHeader ? (
          <>
            <div className="om-category-manager-detail-header-row">
              <NestedBackButton
                destination={ruleKey ? (categoryKey ? "categoryManagerCategory" : "categoryManagerList") : "categoryManagerList"}
                className="om-button om-button-secondary"
                iconSize={18}
                onBack={goBack}
              />
              <div className="om-category-manager-heading">
                <h2 id="category-manager-title">{title}</h2>
              </div>
            </div>
            {variant === "sheet" ? (
              <button type="button" className="om-icon-button" aria-label={c("close")} onClick={requestClose}><X size={18} /></button>
            ) : null}
          </>
        ) : (
          <>
            {hasBack ? (
              <NestedBackButton
                destination={ruleKey ? (categoryKey ? "categoryManagerCategory" : "categoryManagerList") : "categoryManagerList"}
                className="om-button om-button-secondary"
                iconSize={18}
                onBack={goBack}
              />
            ) : <span className="om-category-manager-header-icon"><Inbox size={18} /></span>}
            <div className="om-category-manager-heading">
              <h2 id="category-manager-title">{title}</h2>
              {!hasBack ? <p>{c("intro")}</p> : null}
            </div>
            {variant === "sheet" ? (
              <button type="button" className="om-icon-button" aria-label={c("close")} onClick={requestClose}><X size={18} /></button>
            ) : null}
          </>
        )}
      </header>
      {status ? <div className="om-category-manager-status" role="status" aria-live="polite">{status}</div> : null}
      <div className={"om-category-manager-body" + (variant === "sheet" ? " om-sheet-body" : "")}><AiFeatureNotice ai={ai} />{body}</div>
    </div>
  );

  const discardDialog = <ConfirmDialog
    open={Boolean(discardIntent)}
    title={c("discardTitle")}
    onClose={() => setDiscardIntent(null)}
    actions={<>
      <button type="button" className="om-button om-button-secondary" onClick={() => setDiscardIntent(null)}>{c("keepEditing")}</button>
      <button type="button" className="om-button om-button-danger" onClick={confirmDiscard}>{c("discardDraft")}</button>
    </>}
  ><p>{c("discardBody")}</p></ConfirmDialog>;

  if (variant === "page") return <AccountNamesContext.Provider value={accountNames}>{panel}{discardDialog}</AccountNamesContext.Provider>;
  return (
    <AccountNamesContext.Provider value={accountNames}>
      <div className="om-sheet-overlay om-category-manager-overlay" onMouseDown={(event) => {
        if (event.target === event.currentTarget) requestClose();
      }}>
        {panel}
      </div>
      {discardDialog}
    </AccountNamesContext.Provider>
  );
}
function CategoryList({
  copy: c,
  customLabels,
  loadingRules,
  ruleError,
  ruleCounts,
  mailStatusDestinations,
  newCategoryTriggerRef,
  onCreateCategory,
  onOpenCategory
}: {
  copy: ReturnType<typeof useTranslations>;
  customLabels: EmailLabelSummary[];
  loadingRules: boolean;
  ruleError: string;
  ruleCounts: (target: EmailTriageRuleTarget) => { enabled: number; total: number };
  mailStatusDestinations: Array<{ view: MailStatus; name: string; description: string }>;
  newCategoryTriggerRef: RefObject<HTMLButtonElement | null>;
  onCreateCategory: () => void;
  onOpenCategory: (key: string) => void;
}) {
  const [defaultOpen, setDefaultOpen] = useBrowserState(false, () => {
    try { return localStorage.getItem("om-category-default-open") === "true"; } catch { return false; }
  });
  const [customizedOpen, setCustomizedOpen] = useBrowserState(true, () => {
    try { return localStorage.getItem("om-category-customized-open") !== "false"; } catch { return true; }
  });
  function toggleDefault() {
    setDefaultOpen(!defaultOpen);
    try { localStorage.setItem("om-category-default-open", String(!defaultOpen)); } catch { /* Optional preference. */ }
  }
  function toggleCustomized() {
    setCustomizedOpen(!customizedOpen);
    try { localStorage.setItem("om-category-customized-open", String(!customizedOpen)); } catch { /* Optional preference. */ }
  }
  return (
    <div className="om-category-sections">
      {ruleError ? <div className="om-banner om-banner-warning" role="status">{c("countsUnavailable")}</div> : null}
      <CategorySection title={c("customized")} count={customLabels.length} collapsible open={customizedOpen} onToggle={toggleCustomized} action={customLabels.length > 0 ? (
        <button ref={newCategoryTriggerRef} type="button" className="om-button om-button-primary" onClick={onCreateCategory}>
          <Plus size={15} /> {c("newCategory")}
        </button>
      ) : undefined}>
        {customLabels.length === 0 ? <div className="om-category-empty-state">
          <FolderPlus size={22} />
          <p>{c("emptyCustomized")}</p>
          <button ref={newCategoryTriggerRef} type="button" className="om-button om-button-primary" onClick={onCreateCategory}><Plus size={15} /> {c("newCategory")}</button>
        </div> : customLabels.map((label) => (
          <CategoryRow
            key={label.id}
            name={label.name}
            description={label.routingInstructions || label.description || c("automaticMatching")}
            counts={ruleCounts({ kind: "category", labelId: label.id })}
            loadingRules={loadingRules}
            muted={label.status === "archived"}
            statusLabel={label.status === "archived" ? c("archivedLabel") : undefined}
            onOpen={() => onOpenCategory(`custom:${label.id}`)}
          />
        ))}
      </CategorySection>

      <CategorySection title={c("default")} count={mailStatusDestinations.length} collapsible open={defaultOpen} onToggle={toggleDefault}>
        {mailStatusDestinations.map((destination) => (
          <CategoryRow
            key={destination.view}
            name={destination.name}
            description={destination.description}
            counts={ruleCounts({ kind: "workflow", view: destination.view })}
            loadingRules={loadingRules}
            onOpen={() => onOpenCategory(`workflow:${destination.view}`)}
          />
        ))}
      </CategorySection>

    </div>
  );
}
function CategoryCreate({ copy: c, name, matching, mode, onMode, groups, onGroups, error, busy, nameRef, onName, onMatching, onCancel, onCreate }: {
  copy: ReturnType<typeof useTranslations>;
  name: string;
  matching: string;
  mode: CreationMode;
  onMode: (value: CreationMode) => void;
  groups: EmailTriageRuleConditionGroup[];
  onGroups: (groups: EmailTriageRuleConditionGroup[]) => void;
  error: string;
  busy: boolean;
  nameRef: RefObject<HTMLInputElement | null>;
  onName: (value: string) => void;
  onMatching: (value: string) => void;
  onCancel: () => void;
  onCreate: (asWritten?: boolean) => void;
}) {
  const ai = useAiCapabilities();
  const [meaningOnly, setMeaningOnly] = useState(false);
  const asWritten = mode === "describe" && meaningOnly;
  const ready = Boolean(name.trim() && (mode !== "describe" || matching.trim()) && (!asWritten || matching.trim().length <= 1000) &&
    (mode !== "conditions" || groups.every(group => group.conditions.every(condition => condition.matchValue.trim()))));
  const choices: CreationMode[] = ai?.available ? ["describe", "conditions", "manual"] : ["conditions", "manual"];
  return <form className="om-category-create" onSubmit={(event) => { event.preventDefault(); if (ready && !busy) onCreate(asWritten); }}>
    <div className="om-category-create-fields">
      {error ? <div className="om-banner om-banner-error" role="alert">{error}</div> : null}
      <label className="om-field">
        <span className="om-label">{c("name")}</span>
        <input ref={nameRef} className="om-input" value={name} onChange={(event) => onName(event.target.value)} maxLength={80} autoComplete="off" />
      </label>
      <fieldset className="om-category-method">
        <legend className="om-label">{c("methodTitle")}</legend>
        <div>
          {choices.map(choice => <label key={choice}>
            <input type="radio" name="category-method" checked={mode === choice} onChange={() => onMode(choice)} />
            {c(`methods.${choice}`)}
          </label>)}
        </div>
      </fieldset>
      {mode === "describe" ? <>
        <label className="om-field">
          <span className="om-label">{c("categoryDefinition")}</span>
          <textarea className="om-input" value={matching} onChange={(event) => onMatching(event.target.value)} placeholder={c("categoryDefinitionExample")} rows={4} />
        </label>
        <div className="om-category-evaluation">
          <label className="om-checkbox-row">
            <input type="checkbox" checked={meaningOnly} onChange={event => setMeaningOnly(event.target.checked)} aria-describedby="category-evaluation-hint" />
            {c("useFullMeaning")}
          </label>
          <p id="category-evaluation-hint" className="om-hint">{c(meaningOnly ? "asWrittenHint" : "categoryCreateHint")}</p>
        </div>
      </> : mode === "conditions" ? <fieldset className="om-category-create-conditions">
        <legend className="om-label">{c("categoryConditions")}</legend>
        <p className="om-hint">{c("categoryConditionsHint")}</p>
        <RuleGroupEditor copy={c} groups={groups} onGroups={onGroups} allowMeaning={false} />
      </fieldset> : <p className="om-hint">{c("manualAddHint")}</p>}
    </div>
    <footer className="om-category-create-footer">
      <button type="button" className="om-button om-button-secondary" disabled={busy} onClick={onCancel}>{c("cancel")}</button>
      <button type="submit" className="om-button om-button-primary" disabled={busy || !ready}>
        <FolderPlus size={15} /> {busy ? c("creatingCategory") : asWritten ? c("asWritten") : mode === "manual" ? c("createEmptyCategory") : c("createCategory")}
      </button>
    </footer>
  </form>;
}
function CategoryConfirm({
  copy: c,
  label,
  version,
  previewMessages,
  busy,
  onActivate,
  delayed,
  stalled,
  onKeepChecking,
  onEdit,
  onCancel,
  onClarify,
  onDirectPolicy,
  onRetry
}: {
  copy: ReturnType<typeof useTranslations>;
  label: EmailLabelSummary;
  version: EmailLabelPolicyVersionSummary | null;
  previewMessages: CategoryInterpretationPreviewMessage[];
  busy: boolean;
  onActivate: (versionId: string) => void;
  delayed: boolean;
  stalled: boolean;
  onKeepChecking: () => void;
  onEdit: () => void;
  onCancel: () => void;
  onClarify: (answer: string) => void;
  onDirectPolicy: (policy: DirectCategoryPolicy) => void;
  onRetry: () => void;
}) {
  const { mailLabels } = useProductTransport();
  const [clarificationAnswer, setClarificationAnswer] = useState("");
  const [selectedClarificationOption, setSelectedClarificationOption] = useState("");
  const [directOpenFor, setDirectOpenFor] = useState<string | null>(null);
  const [directKind, setDirectKind] = useState<DirectCategoryPolicy["kind"]>("authenticated_domain_family");
  const [directValue, setDirectValue] = useState("");
  const [directSuggestions, setDirectSuggestions] = useState<Array<{ kind: DirectCategoryPolicy["kind"]; value: string; matchCount: number; senderExamples: string[] }>>([]);
  const policy = version?.policy;
  const failed = Boolean(version && (version.status === "failed" || version.previewStatus === "failed"));
  const needsFallbackClarification = version?.failureCode === "runtime_contract_failure"
    || version?.failureCode === "invalid_policy"
    || (version?.failureCode === "clarification_required" && !version.clarification);
  const clarificationFailure = Boolean(version && (version.failureCode === "clarification_required" || needsFallbackClarification));
  const clarificationPrompt = needsFallbackClarification
    ? c("confirmFallbackClarification", { name: label.name })
    : version?.clarification ?? c("confirmClarification");
  const fallbackSenderOnly = c("confirmFallbackSenderOnly", { name: label.name });
  const fallbackAnyMention = c("confirmFallbackAnyMention", { name: label.name });
  const usesFallbackOptions = !version?.clarificationOptions?.length;
  const clarificationOptions = usesFallbackOptions
    ? [fallbackSenderOnly, fallbackAnyMention]
    : version?.clarificationOptions ?? [];
  const clarificationResponse = [selectedClarificationOption, clarificationAnswer.trim()].filter(Boolean).join("\n");
  // An answer was already sent back to Alba once and it still could not make a
  // rule: offer a direct, editable rule so the user is never stuck in a loop.
  const clarifiedOnce = Boolean(version?.definition?.includes(CLARIFICATION_ANSWER_MARKER));
  const directOpen = Boolean(version && directOpenFor === version.id);
  const showDirectPanel = failed && (needsFallbackClarification || directOpen || (clarificationFailure && clarifiedOnce));
  const directValueLabel = directKind === "authenticated_sender"
    ? c("directSenderLabel")
    : directKind === "authenticated_domain_family"
      ? c("directDomainLabel")
      : c("directPhraseLabel");
  const ai = useAiCapabilities();
  const directSuggestionDefinition = version?.definition || label.routingInstructions || label.description;

  const [directSuggestionState, setDirectSuggestionState] = useState<"idle" | "loading" | "loaded">(showDirectPanel ? "loading" : "idle");
  const suggestionError = c("errorDirectSuggestions");
  if (useInputsChanged(showDirectPanel, label.id, directSuggestionDefinition, mailLabels, suggestionError)) {
    setDirectSuggestions([]);
    setDirectSuggestionState(showDirectPanel ? "loading" : "idle");
  }
  useEffect(() => {
    if (!showDirectPanel) return;
    let cancelled = false;
    void mailLabels.requestDirectPolicySuggestions(label.id, directSuggestionDefinition, suggestionError)
      .then((suggestions) => suggestions.flatMap((suggestion) => (
        suggestion.kind === "authenticated_domain_family"
          && typeof suggestion.value === "string"
          && typeof suggestion.matchCount === "number"
          && Array.isArray(suggestion.senderExamples)
          ? [{ kind: "authenticated_domain_family" as const, value: suggestion.value, matchCount: suggestion.matchCount, senderExamples: suggestion.senderExamples.filter((sender): sender is string => typeof sender === "string") }]
          : []
      )))
      .then((suggestions) => {
      if (!cancelled) {
        setDirectSuggestions(suggestions);
        setDirectSuggestionState("loaded");
      }
    }).catch(() => {
      if (!cancelled) {
        setDirectSuggestions([]);
        setDirectSuggestionState("loaded");
      }
    });
    return () => { cancelled = true; };
  }, [directSuggestionDefinition, label.id, showDirectPanel, mailLabels, suggestionError]);

  function toggleClarificationOption(option: string) {
    setSelectedClarificationOption((current) => current === option ? "" : option);
  }
  function continueClarification() {
    // The two built-in options have a fixed meaning, so they map straight to a
    // deterministic rule instead of another AI round that can fail the same way.
    if (usesFallbackOptions && !clarificationAnswer.trim()) {
      if (selectedClarificationOption === fallbackAnyMention && label.name.trim()) {
        onDirectPolicy({ kind: "text_contains", value: label.name.trim() });
        return;
      }
      if (selectedClarificationOption === fallbackSenderOnly && version) {
        setDirectKind("authenticated_domain_family");
        setDirectOpenFor(version.id);
        return;
      }
    }
    onClarify(clarificationResponse);
  }
  const lifecycleState = version ? categoryInterpretationClientState(version) : "compiling";
  const compiling = lifecycleState === "compiling" || lifecycleState === "preview";
  const showStalled = stalled && compiling;
  const ready = version && (version.status === "ready" || version.status === "active") && !failed;
  const progressMessage = lifecycleState === "preview"
    ? (version && version.previewTotal > 0
        ? c("confirmPreviewRunningWithCount", { count: version.previewCompleted, total: version.previewTotal })
        : c("confirmPreviewRunning"))
    : c("confirmCompiling");
  const activationDisabled = busy || compiling || failed || !ready || !version;
  const policyClauses = !policy ? [] : policy.version === 2 ? policy.clauses
    : policy.hardGroups.length ? policy.hardGroups.map(group => ({ conditions: group.conditions, semanticCondition: policy.semanticRemainder }))
    : [{ conditions: [], semanticCondition: policy.semanticRemainder }];
  const executionClass = policy?.version === 2 ? policy.executionClass : !policy?.semanticRemainder ? "fast" : policy.hardGroups.length > 0 ? "smart" : "ai_first";
  const executionLabel = executionClass === "fast" ? c("matchingFast") : executionClass === "smart" ? c("matchingSmart") : c("matchingAiFirst");
  const executionHint = executionClass === "fast" ? c("matchingFastHint") : executionClass === "smart" ? c("matchingSmartHint") : c("matchingAiFirstHint");

  return (
    <div className="om-category-confirm">
      <section className="om-category-detail-section" aria-labelledby="category-confirm-heading">
        <div className="om-category-detail-section-heading">
          <div><h3 id="category-confirm-heading">{c("confirmTitle")}</h3><p>{label.status === "active" ? c("confirmReplacementHint") : c("confirmHint")}</p></div>
          <span className="om-category-status-badge">{label.name}</span>
        </div>

        {compiling && !showStalled ? <div className="om-category-manager-state" role="status"><Loader size={18} /><p>{progressMessage}</p></div> : null}


        {delayed && compiling && !showStalled ? (
          <div className="om-banner om-banner-warning" role="status">
            <AlertTriangle size={16} />
            <span>{c("confirmDelayed")}</span>
            <button type="button" className="om-button om-button-secondary" disabled={busy} onClick={onKeepChecking}>{c("confirmKeepChecking")}</button>
          </div>
        ) : null}
        {showStalled ? (
          <div className="om-banner om-banner-warning" role="alert">
            <AlertTriangle size={16} />
            <span>{c("confirmStalled")}</span>
          </div>
        ) : null}
        {failed && version && !clarificationFailure ? (
          <div className="om-banner om-banner-warning" role="alert">
            <AlertTriangle size={16} />
            <span>{version.clarification ?? c("confirmFailure")}</span>
          </div>
        ) : null}

        {ai?.available && failed && clarificationFailure && !directOpen && !version?.counterexamples && directSuggestionDefinition.trim() ? (
          <div className="om-category-as-written">
            <strong>{c("asWrittenTitle")}</strong>
            <p dir="auto">{directSuggestionDefinition}</p>
            <p className="om-hint">{c("asWrittenHint")}</p>
            <button type="button" className="om-button om-button-primary" disabled={busy || directSuggestionDefinition.trim().length > 1000} onClick={() => onDirectPolicy({ kind: "semantic", value: directSuggestionDefinition.trim() })}>{c("asWritten")}</button>
          </div>
        ) : null}
        {failed && clarificationFailure && !needsFallbackClarification ? <div className="om-category-confirm-answer"><p>{clarificationPrompt}</p><p className="om-hint">{c("confirmAnswerHint")}</p>{clarificationOptions.map((option) => { const selected = selectedClarificationOption === option; return <button type="button" key={option} className={"om-button om-category-confirm-option " + (selected ? "om-button-primary" : "om-button-secondary")} aria-pressed={selected} disabled={busy} onClick={() => toggleClarificationOption(option)}>{option}</button>; })}<label className="om-field"><span className="om-label">{c("confirmAnswer")}</span><textarea className="om-input" rows={3} value={clarificationAnswer} onChange={(event) => setClarificationAnswer(event.target.value)} /></label><button type="button" className="om-button om-button-primary" disabled={busy || !clarificationResponse} onClick={continueClarification}>{c("confirmContinue")}</button></div> : null}
        {showDirectPanel ? (
          <div className="om-category-confirm-answer">
            <h4>{c("directTitle")}</h4>
            <p className="om-hint">{directOpen ? c("directSenderHint", { name: label.name }) : clarifiedOnce && !needsFallbackClarification ? c("directAfterClarifyHint") : c("directHint")}</p>
            {directSuggestionState === "loading" ? <p className="om-hint">{c("directLooking")}</p> : null}
            {directSuggestionState === "loaded" && directSuggestions.length > 0 ? <div className="om-category-confirm-answer">
              {directSuggestions.map((suggestion) => <div key={suggestion.kind + ":" + suggestion.value}>
                <p className="om-hint">{c("directSuggested", { count: suggestion.matchCount })}</p>
                <button type="button" className="om-button om-button-primary" disabled={busy} onClick={() => onDirectPolicy({ kind: suggestion.kind, value: suggestion.value })}>{c("directUseDomain", { domain: suggestion.value })}</button>
              </div>)}
            </div> : null}
            {directSuggestionState === "loaded" && directSuggestions.length === 0 ? <p className="om-hint">{c("directNoSuggestions")}</p> : null}
            <div role="radiogroup" aria-label={c("directTitle")}>
              <label><input type="radio" name="direct-category-policy" checked={directKind === "authenticated_sender"} onChange={() => setDirectKind("authenticated_sender")} /> {c("directSender")}</label>
              <label><input type="radio" name="direct-category-policy" checked={directKind === "authenticated_domain_family"} onChange={() => setDirectKind("authenticated_domain_family")} /> {c("directDomain")}</label>
              <label><input type="radio" name="direct-category-policy" checked={directKind === "text_contains"} onChange={() => setDirectKind("text_contains")} /> {c("directPhrase")}</label>
            </div>
            <label className="om-field"><span className="om-label">{directValueLabel}</span><input className="om-input" value={directValue} onChange={(event) => setDirectValue(event.target.value)} /></label>
            <button type="button" className="om-button om-button-primary" disabled={busy || !directValue.trim()} onClick={() => onDirectPolicy({ kind: directKind, value: directValue.trim() })}>{c("directSubmit")}</button>
          </div>
        ) : null}
        {showStalled || (failed && !clarificationFailure) ? <button type="button" className="om-button om-button-primary" disabled={busy} onClick={onRetry}><RotateCcw size={15} /> {c("retryInterpretation")}</button> : null}
        {ready && policy ? (
          <div className="om-category-confirm-interpretation">
            <div className={`om-banner ${executionClass === "ai_first" ? "om-banner-warning" : "om-banner-info"}`} role="status">
              <div><strong>{executionLabel}</strong><p className="om-hint">{executionHint}</p></div>
              {executionClass === "ai_first" && version ? <p className="om-hint">
                {c("matchingAiFirstEstimate", { count: version.previewTotal })}
              </p> : null}
            </div>

            {policyClauses.some(clause => clause.conditions.length || clause.semanticCondition) ? <div className="om-category-confirm-group">
              <span className="om-label">{c("confirmMatchWhen")}</span>
              <ul>{policyClauses.map((group, groupIndex) => <li key={groupIndex}>
                {groupIndex > 0 ? <em className="om-confirm-or">{c("orLabel")}</em> : null}
                <span className="om-confirm-group-conditions">{group.conditions.map((condition, conditionIndex) => <span key={`${condition.type}:${condition.value}`}>{conditionIndex > 0 ? <em className="om-confirm-and">{c("andLabel")}</em> : null}{formatPolicyCondition(condition, c)}</span>)}
                  {group.semanticCondition ? <span className="om-category-confirm-remainder">
                    {group.conditions.length ? <em className="om-confirm-and">{c("andLabel")}</em> : null}
                    {c("matchTypes.semantic_matches")} · <span>{group.semanticCondition}</span>
                  </span> : null}
                </span>
              </li>)}</ul>
            </div> : null}

            {policy.vetoes.length > 0 ? <div className="om-category-confirm-group">
              <span className="om-label">{c("confirmNeverMatch")}</span>
              <ul>{policy.vetoes.map((veto, vetoIndex) => <li key={vetoIndex}>{formatPolicyCondition(veto, c)}</li>)}</ul>
            </div> : null}

            {policy.explanation.length > 0 ? <div className="om-category-confirm-group">
              <span className="om-label">{c("confirmExplanation")}</span>
              <ul>{policy.explanation.map((line, lineIndex) => <li key={lineIndex}>{line}</li>)}</ul>
            </div> : null}
          </div>
        ) : null}

        {ready && version ? <div className="om-category-confirm-preview">
          <span className="om-label">{c("confirmPreview")}</span>
          {version.previewStatus === "running" ? (
            version.previewTotal > 0
              ? <p className="om-hint">{c("confirmPreviewRunningWithCount", { count: version.previewCompleted, total: version.previewTotal })}</p>
              : <p className="om-hint">{c("confirmPreviewRunning")}</p>
          ) : null}
          {version.previewStatus === "succeeded" ? (
            version.previewMatched === 0
              ? <p className="om-hint">{c("confirmPreviewEmpty")}</p>
              : <>
                <p className="om-hint">{c("confirmPreviewCount", { matched: version.previewMatched, total: version.previewTotal })}</p>
                <ul>{previewMessages.slice(0, 5).map((message) => <li key={message.id}><strong>{message.sender}</strong> — {message.subject}<br /><small>{message.snippet}</small></li>)}</ul>
              </>
          ) : null}
        </div> : null}
      </section>

      <div className="om-actions-row om-category-confirm-actions">
        <button type="button" className="om-button om-button-secondary" disabled={busy} onClick={onCancel}>
          {label.status === "active" ? c("confirmCancelReplacement") : c("confirmCancel")}
        </button>
        <button type="button" className="om-button om-button-secondary" disabled={busy} onClick={onEdit}>{c("confirmEdit")}</button>
        {!failed ? <button type="button" className="om-button om-button-primary" disabled={activationDisabled || !version} onClick={() => version && onActivate(version.id)}>
          <Save size={15} /> {c("confirmActivate")}
        </button> : null}
      </div>
    </div>
  );
}
function formatPolicyCondition(condition: { type: EmailLabelIntentConditionType; value: string }, c: ReturnType<typeof useTranslations>) {
  const labels = c.raw("policyConditionLabels") as Record<string, string>;
  const template = labels[condition.type] ?? condition.type;
  const text = typeof template === "string" ? template.replace("{value}", condition.value) : String(template);
  return text.charAt(0).toUpperCase() + text.slice(1);
}
function CategorySection({ title, action, children, count, collapsible, open = true, onToggle }: { title: string; action?: React.ReactNode; children: React.ReactNode; count?: number; collapsible?: boolean; open?: boolean; onToggle?: () => void }) {
  return (
    <section className="om-category-section">
      <div className="om-category-section-heading">
        {collapsible ? <button type="button" className="om-category-section-toggle" onClick={onToggle} aria-expanded={open}><ChevronRight className={open ? "is-open" : undefined} size={16} /><span>{title}</span>{count !== undefined ? <small>{count}</small> : null}</button> : <h3>{title}</h3>}
        {action}
      </div>
      {open ? <div className="om-category-list">{children}</div> : null}
    </section>
  );
}
function CategoryRow({ name, description, counts, loadingRules = false, muted, statusLabel, onOpen }: {
  name: string;
  description: string;
  counts?: { enabled: number; total: number };
  loadingRules?: boolean;
  muted?: boolean;
  statusLabel?: string;
  onOpen: () => void;
}) {
  const c = useTranslations("route.email.categoryManager");
  return (
    <article className={`om-category-row${muted ? " is-muted" : ""}`}>
      <button type="button" className="om-category-row-main" onClick={onOpen}>
        <span><strong>{name}{statusLabel ? <em className="om-category-status-badge">{statusLabel}</em> : null}</strong><small>{description}</small></span>
        {counts ? <span className="om-category-rule-count"><span aria-hidden="true">{loadingRules ? "…" : `${counts.enabled}/${counts.total}`}</span><span className="om-sr-only">{loadingRules ? c("loading") : c("ruleCountDescription", counts)}</span></span> : null}
        <ChevronRight size={17} />
      </button>
    </article>
  );
}
function CategoryDetail({
  categoryKey,
  copy: c,
  labelDraft,
  busy,
  mailStatusDestinations,
  onLabelDraft,
  onSave,
  onRefinementApproved,
  onArchiveRestore,
  onDelete,
  onApprove,
  rules,
  labels,
  onAddRule,
  onOpenRule,
  postCreate,
  onPostCreateDismiss
}: {
  categoryKey: string;
  copy: ReturnType<typeof useTranslations>;
  labelDraft: EmailLabelSummary | null;
  busy: boolean;
  mailStatusDestinations: Array<{ view: MailStatus; name: string; description: string }>;
  onLabelDraft: (label: EmailLabelSummary) => void;
  onSave: () => void;
  onRefinementApproved: () => void;
  onArchiveRestore: (label: EmailLabelSummary) => void;
  onDelete: (label: EmailLabelSummary) => void;
  onApprove: (label: EmailLabelSummary) => void;
  rules: ManagedRule[];
  labels: EmailLabelSummary[];
  onAddRule: () => void;
  onOpenRule: (rule: ManagedRule) => void;
  postCreate: boolean;
  onPostCreateDismiss: () => void;
}) {
  const workflow = categoryKey.startsWith("workflow:")
    ? mailStatusDestinations.find((candidate) => candidate.view === categoryKey.slice("workflow:".length))
    : undefined;
  return (
    <div className="om-category-detail">
      {workflow ? (
        <div className="om-category-detail-summary">
          <span className="om-category-manager-header-icon"><Inbox size={18} /></span>
          <div><h3>{workflow.name}</h3><p>{workflow.description}</p></div>
        </div>
      ) : labelDraft ? (
        <section className="om-category-detail-section" aria-labelledby="category-details-heading">
          <div className="om-category-detail-section-heading">
            <div><h3 id="category-details-heading">{c("details")}</h3><p>{labelDraft.applicationMode === "manual" ? c("manualCategoryHint") : c("confirmReplacementHint")}</p></div>
            {labelDraft.status === "archived" ? <span className="om-category-status-badge">{c("archivedLabel")}</span> : null}
          </div>
          <div className={labelDraft.applicationMode === "manual" ? "om-category-rename" : "om-category-form"}>
            <label className="om-field"><span className="om-label">{c("name")}</span><input className="om-input" value={labelDraft.name} onChange={(event) => onLabelDraft({ ...labelDraft, name: event.target.value })} /></label>
            {labelDraft.applicationMode === "manual" ? null : <label className="om-field"><span className="om-label">{c("categoryDefinition")}</span><textarea className="om-input" rows={5} value={labelDraft.routingInstructions || labelDraft.description} onChange={(event) => onLabelDraft({ ...labelDraft, description: event.target.value, routingInstructions: event.target.value })} placeholder={c("categoryDefinitionExample")} /></label>}
            <div className="om-actions-row">
              <button type="button" className="om-button om-button-primary" disabled={busy || !labelDraft.name.trim() || (labelDraft.applicationMode !== "manual" && !(labelDraft.routingInstructions || labelDraft.description).trim())} onClick={onSave}><Save size={15} /> {c("save")}</button>
              {labelDraft.status === "proposed" ? <button type="button" className="om-button om-button-secondary" disabled={busy} onClick={() => onApprove(labelDraft)}><Plus size={15} /> {c("approveProposal")}</button> : null}
            </div>
          </div>
        </section>
      ) : <CategoryManagerSkeleton label="Loading…" />}

      {labelDraft?.status === "active" && labelDraft.applicationMode !== "manual" ? <section className="om-category-detail-section" aria-labelledby="category-matching-heading">
        <div className="om-category-detail-section-heading"><div><h3 id="category-matching-heading">{c("matchingQuality")}</h3><p>{c("matchingQualityHint")}</p></div></div>
        <EmailLabelRefinementPanel label={labelDraft} onApproved={onRefinementApproved} />
      </section> : null}

      {workflow || labelDraft?.status === "active" ? <section className="om-category-detail-section om-category-rules" aria-labelledby="category-rules-heading">
        <div className="om-category-detail-section-heading"><div><h3 id="category-rules-heading">{labelDraft?.applicationMode === "manual" ? c("manualCategoryRules") : c("triageRules")}</h3><p>{labelDraft?.applicationMode === "manual" ? c("manualCategoryRulesHint") : c("triageRulesHint")}</p></div><button type="button" className="om-button om-button-secondary" onClick={onAddRule}>{c("addTriageRule")}</button></div>
        {rules.length === 0 ? <p className="om-category-empty">{c("noTriageRules")}</p> : rules.map((rule) => <RuleRow key={rule.id} rule={rule} categoryLabels={labels} labels={c.raw("matchTypes") as Record<EmailTriageRuleMatchType, string>} mailStatusDestinations={mailStatusDestinations} customCategoryFallback={c("customCategoryFallback")} enabledLabel={c("ruleEnabled")} disabledLabel={c("ruleDisabled")} t={c} onOpen={() => onOpenRule(rule)} />)}
      </section> : null}

      {labelDraft?.status === "active" && labelDraft.applicationMode !== "manual" ? <section className="om-category-detail-section" aria-labelledby="category-existing-heading">
        <div className="om-category-detail-section-heading"><div><h3 id="category-existing-heading">{c("existingMail")}</h3><p>{c("existingMailHint")}</p></div></div>
        <EmailLabelRecentReview label={labelDraft} postCreate={postCreate} onPostCreateDismiss={onPostCreateDismiss} />
      </section> : null}

      {(workflow?.view && destructiveMailStatuses.has(workflow.view)) ? <div className="om-banner om-banner-warning"><AlertTriangle size={16} />{c("destructive")}</div> : null}

      {labelDraft ? <section className="om-category-archive" aria-labelledby="category-archive-heading">
        <div className="om-category-detail-section-heading"><div><h3 id="category-archive-heading">{c("archiveSection")}</h3><p>{c("archiveHint")}</p></div></div>
        {labelDraft.status === "archived" ? <button type="button" className="om-button om-button-danger" disabled={busy} onClick={() => onDelete(labelDraft)}>{c("delete")}</button> : null}
        <button type="button" className="om-button om-button-secondary" disabled={busy} onClick={() => onArchiveRestore(labelDraft)}>{labelDraft.status === "archived" ? <RotateCcw size={15} /> : <Archive size={15} />}{labelDraft.status === "archived" ? c("restore") : c("archive")}</button>
      </section> : null}

    </div>
  );
}
function RuleDetail({ copy: c, draft, editingRule, labels, preview, previewLoading, previewPaused, previewError, recentProgress, busy, intent, message, proposal, proposing, mailStatusDestinations, onIntent, onPropose, onDraft, onPreview, onSave, onCancelEdit, onApplyRecent, onToggle, onDelete }: {
  copy: ReturnType<typeof useTranslations>;
  draft: RuleDraft;
  editingRule?: ManagedRule;
  labels: EmailLabelSummary[];
  preview: TriageRuleSetPreviewStatus | null;
  previewLoading: boolean;
  previewPaused: boolean;
  previewError: boolean;
  recentProgress: RecentProgress | null;
  busy: boolean;
  intent: string;
  message: string;
  proposal: EmailTriageRuleProposal | null;
  mailStatusDestinations: Array<{ view: MailStatus; name: string }>;
  proposing: boolean;
  onIntent: (value: string) => void;
  onPropose: () => void;
  onDraft: (draft: RuleDraft) => void;
  onPreview: () => void;
  onSave: () => Promise<boolean>;
  onCancelEdit: () => void;
  onApplyRecent: () => void;
  onToggle?: () => void;
  onDelete?: () => void;
}) {
  const destructive = destructiveMailStatuses.has(movedToStatus(draft.target));
  const ai = useAiCapabilities();
  const [advanced, setAdvanced] = useState(false);
  const showManual = advanced || (!editingRule && ai?.available === false);
  const scopeLabel = draft.scopeLabelId ? labels.find(label => label.id === draft.scopeLabelId) : undefined;
  const semantic = draft.groups.some(group => group.conditions.some(condition => condition.matchType === "semantic_matches"));
  const saveReady = !semantic || (preview?.status === "succeeded" && !preview.failed);
  const complete = draft.groups.length > 0 && draft.groups.every(group => group.conditions.length > 0 && group.conditions.every(condition => condition.matchValue.trim()));
  const pending = preview?.status === "pending" || preview?.status === "running";
  async function save() { if (await onSave()) setAdvanced(false); }
  return <div className="om-rule-detail">
    {semantic ? <p className="om-hint">{c("meaningHint")}</p> : null}
    {semantic && !saveReady ? <p className="om-hint">{c("meaningPreviewRequired")}</p> : null}
    {message ? <div className="om-banner om-banner-warning" role="alert"><AlertTriangle size={16} /><span>{message}</span></div> : null}
    {editingRule?.conflictRuleIds?.length ? <div className="om-banner om-banner-warning"><AlertTriangle size={16} /><span>{editingRule.isEffective ? c("ruleConflictWinner") : c("ruleConflictLoser")}{c("conflict")}</span></div> : null}
    {!editingRule && !proposal && !showManual ? <div className="om-rule-composer">
      <RuleDestinationField copy={c} draft={draft} labels={labels} scopeLabel={scopeLabel} onDraft={onDraft} mailStatusDestinations={mailStatusDestinations} />
      <label className="om-field"><span className="om-label">{c("describeMatch")}</span><textarea className="om-input" rows={4} value={intent} onChange={event => onIntent(event.target.value)} placeholder={c("describeMatchPlaceholder")} /></label>
      <p className="om-hint">{c("suggestHint")}</p>
      <div className="om-actions-row">
        <button type="button" className="om-button om-button-primary" disabled={!ai?.available || proposing || !intent.trim()} onClick={onPropose}>{proposing ? c("thinking") : c("suggestRule")}</button>
        {ai?.available && !destructive ? <button type="button" className="om-button om-button-secondary" disabled={proposing || intent.trim().length > 300} onClick={() => {
          onDraft({ ...draft, groups: [{ conditions: [{ matchType: "semantic_matches", matchValue: intent.trim() }] }] });
          setAdvanced(true);
        }}>{c("meaningInstead")}</button> : null}
        <button type="button" className="om-button om-button-secondary" disabled={proposing} onClick={() => setAdvanced(true)}>{c("manualSetup")}</button>
      </div>
    </div> : null}
    {(editingRule || proposal) && !advanced ? <section className="om-rule-proposal" aria-labelledby="rule-proposal-title">
      <span id="rule-proposal-title" className="om-label">{proposal ? c("proposalTitle") : c("savedRuleTitle")}</span>
      <RuleScopeSummary copy={c} scopeLabel={scopeLabel} target={draft.target} labels={labels} mailStatusDestinations={mailStatusDestinations} />
      <RulePresentation draft={draft} labels={labels} mailStatusDestinations={mailStatusDestinations} copy={c} />
      {proposal?.warnings.length ? <details className="om-rule-details"><summary>{c("ruleDetails")} ({proposal.warnings.length})</summary><ul>{proposal.warnings.map(warning => <li key={warning}>{warning}</li>)}</ul></details> : null}
      <div className="om-actions-row">
        <button type="button" className="om-button om-button-secondary" disabled={busy} onClick={() => setAdvanced(true)}>{c("editConditions")}</button>
        {proposal ? <button type="button" className="om-button om-button-primary" disabled={busy || !complete || !saveReady || (semantic && destructive)} onClick={() => void save()}><Save size={15} /> {c("approveRule")}</button> : null}
      </div>
    </section> : null}
    {showManual ? <>
      <RuleDestinationField copy={c} draft={draft} labels={labels} scopeLabel={scopeLabel} onDraft={onDraft} mailStatusDestinations={mailStatusDestinations} />
      <RuleGroupEditor copy={c} allowMeaning={Boolean(ai?.available && !destructive)} groups={draft.groups} onGroups={groups => onDraft({ ...draft, groups })} />
      <div className="om-rule-preview"><RulePresentation draft={draft} labels={labels} mailStatusDestinations={mailStatusDestinations} copy={c} /></div>
      {destructive ? <div className="om-banner om-banner-warning"><AlertTriangle size={16} />{c("destructive")}</div> : null}
      <div className="om-actions-row">
        {editingRule || !proposal ? <button type="button" className="om-button om-button-secondary" disabled={busy} onClick={() => { onCancelEdit(); setAdvanced(false); }}>{c("cancelRuleEdit")}</button> : <NestedBackButton destination="categoryManagerProposal" label={c("backToProposal")} onBack={() => setAdvanced(false)} />}
        <button type="button" className="om-button om-button-primary" disabled={busy || !complete || !saveReady || (semantic && destructive)} onClick={() => void save()}><Save size={15} /> {proposal || !editingRule ? c("approveRule") : c("save")}</button>
      </div>
    </> : null}
    {editingRule || proposal || showManual ? <>
      <p className="om-hint">{c("futureDefault")}</p>
      <div className="om-actions-row"><button type="button" className="om-button om-button-secondary" disabled={busy || !complete || previewLoading || (pending && !previewPaused)} onClick={onPreview}>{previewLoading || (pending && !previewPaused) ? c("previewChecking") : previewError || preview?.status === "failed" ? c("previewRetry") : pending ? c("previewCheckProgress") : c("previewMatches")}</button></div>
      {pending ? <div className="om-banner om-banner-info" role="status" aria-live="polite">{c(previewPaused ? "previewStillChecking" : "previewProgress", { completed: preview.completed, total: preview.total })}</div> : null}
      {preview?.status === "succeeded" ? <RulePreviewResults key={preview.id} preview={preview} semantic={semantic} /> : null}
      {previewError || preview?.status === "failed" ? <div className="om-banner om-banner-warning" role="alert">{c("previewFailed")}</div> : null}
    </> : null}
    {editingRule && !advanced && !proposal ? <div className="om-rule-management-actions">
      <button type="button" className="om-button om-button-secondary" disabled={busy} onClick={onToggle}>{editingRule.enabled ? c("disable") : c("enable")}</button>
      <button type="button" className="om-button om-button-secondary" disabled={busy} onClick={onApplyRecent}>{c("applyRecent")}</button>
      <button type="button" className="om-button om-button-danger" disabled={busy} onClick={onDelete}><Trash2 size={15} /> {c("deleteRule")}</button>
    </div> : null}
    {recentProgress && !advanced && !proposal ? (
      <div className="om-hint" role="status" aria-live="polite">
        <strong>{c("previewResults.applyLabel")}</strong>{" "}
        {recentProgress.succeeded === recentProgress.total
          ? c("previewResults.finished", { count: recentProgress.total })
          : c(recentProgress.deadLetter ? "recentProgressDeadLetter" : "recentProgress", {
            completed: recentProgress.succeeded,
            total: recentProgress.total,
            remaining: recentProgress.pending + recentProgress.running + recentProgress.failed,
            deadLetter: recentProgress.deadLetter
          })}
      </div>
    ) : null}
    {ai?.available && (editingRule || proposal) && !advanced ? <div className="om-rule-change">
      <label className="om-field"><span className="om-label">{c("changeRule")}</span><textarea className="om-input" rows={3} value={intent} onChange={event => onIntent(event.target.value)} placeholder={c("changeRulePlaceholder")} /></label>
      <button type="button" className="om-button om-button-secondary" disabled={proposing || !intent.trim()} onClick={onPropose}>{proposing ? c("thinking") : c("updateDraft")}</button>
    </div> : null}
  </div>;
}
function RuleDestinationField({ copy: c, draft, labels, scopeLabel, onDraft, mailStatusDestinations }: { copy: ReturnType<typeof useTranslations>; draft: RuleDraft; labels: EmailLabelSummary[]; scopeLabel?: EmailLabelSummary; onDraft: (draft: RuleDraft) => void; mailStatusDestinations: Array<{ view: MailStatus; name: string }> }) {
  const exclusion = isExclusionTarget(draft.target);
  const mode = <div className="om-segmented om-rule-mode" role="group" aria-label={c("ruleMode")}>
    <button type="button" aria-pressed={!exclusion} onClick={() => exclusion && onDraft({ ...draft, target: switchRuleMode(draft.target) })}>{c("ruleModePut")}</button>
    <button type="button" aria-pressed={exclusion} onClick={() => !exclusion && onDraft({ ...draft, target: switchRuleMode(draft.target) })}>{c("ruleModeKeepOut")}</button>
  </div>;
  if (draft.target.kind === "category") {
    const target = draft.target;
    const category = labels.find((label) => label.id === target.labelId);
    return <div className="om-field">
      {mode}
      <strong>{c("addToCategory", { category: category?.name ?? c("customCategoryFallback") })}</strong>
      <label className="om-checkbox-row"><input type="checkbox" checked={Boolean(target.workflowView)} onChange={(event) => onDraft({ ...draft, rememberedWorkflowView: target.workflowView ?? draft.rememberedWorkflowView, target: { kind: "category", labelId: target.labelId, ...(event.target.checked ? { workflowView: draft.rememberedWorkflowView ?? "important" } : {}) } })} /> {c("alsoSetWorkflow")}</label>
      {target.workflowView ? <label className="om-field"><span className="om-label">{c("destination")}</span><select className="om-input" value={target.workflowView} onChange={(event) => onDraft({ ...draft, rememberedWorkflowView: event.target.value as MailStatus, target: { ...target, workflowView: event.target.value as MailStatus } })}>{mailStatusDestinations.map((destination) => <option key={destination.view} value={destination.view}>{destination.name}</option>)}</select></label> : <p className="om-hint">{c("keepWorkflow")}</p>}
    </div>;
  }
  if (draft.target.kind === "exclude_category") {
    const target = draft.target;
    return <div className="om-field">
      {mode}
      <strong>{c("keepOutOf", { destination: labels.find((label) => label.id === target.labelId)?.name ?? c("customCategoryFallback") })}</strong>
      <p className="om-hint">{c("keepOutHint")}</p>
    </div>;
  }
  const destinations = exclusion ? mailStatusDestinations.filter((destination) => isExcludableMailStatus(destination.view)) : mailStatusDestinations;
  return <div className="om-field om-rule-destination">
    {mode}
    <label className="om-field"><span className="om-label">{exclusion ? c("keepOutDestination") : c("destination")}</span><select className="om-input" value={targetKey(draft.target)} onChange={(event) => onDraft({ ...draft, target: parseTargetKey(event.target.value) })}>
      <optgroup label={c("default")}>{destinations.map((destination) => <option key={destination.view} value={`${exclusion ? "exclude_workflow" : "workflow"}:${destination.view}`}>{destination.name}</option>)}</optgroup>
      {!scopeLabel && labels.length > 0 ? <optgroup label={c("customized")}>{labels.map((label) => <option key={label.id} value={`${exclusion ? "exclude_category" : "category"}:${label.id}`}>{label.name}</option>)}</optgroup> : null}
    </select></label>
    {exclusion ? <p className="om-hint">{c("keepOutHint")}</p> : null}
  </div>;
}
/** The Mail status a rule moves mail to, for the destructive warning. Exclusions move nothing. */
function movedToStatus(target: EmailTriageRuleTarget): MailStatus {
  if (target.kind === "workflow") return target.view;
  if (target.kind === "category" && target.workflowView) return target.workflowView;
  return "important";
}
function isExclusionTarget(target: EmailTriageRuleTarget) {
  return target.kind === "exclude_workflow" || target.kind === "exclude_category";
}
/** "Put mail in" and "Keep mail out of" the same status or category. */
function switchRuleMode(target: EmailTriageRuleTarget): EmailTriageRuleTarget {
  if (target.kind === "workflow") return { kind: "exclude_workflow", view: isExcludableMailStatus(target.view) ? target.view : "suggestions" };
  if (target.kind === "category") return { kind: "exclude_category", labelId: target.labelId };
  if (target.kind === "exclude_workflow") return { kind: "workflow", view: target.view };
  if (target.kind === "exclude_category") return { kind: "category", labelId: target.labelId };
  return target;
}
function RuleScopeSummary({ copy: c, scopeLabel, target, labels, mailStatusDestinations }: { copy: ReturnType<typeof useTranslations>; scopeLabel?: EmailLabelSummary; target: EmailTriageRuleTarget; labels: EmailLabelSummary[]; mailStatusDestinations: Array<{ view: MailStatus; name: string }> }) {
  return <div className="om-rule-scope-summary">
    {scopeLabel ? <><span>{c("inCategory", { category: scopeLabel.name })}</span><ChevronRight size={16} aria-hidden="true" /></> : null}
    <strong>{target.kind === "category" ? c("addToCategory", { category: targetLabel(target, labels, mailStatusDestinations, c("customCategoryFallback")) }) : isExclusionTarget(target) ? c("keepOutOf", { destination: targetLabel(target, labels, mailStatusDestinations, c("customCategoryFallback")) }) : c("moveTo", { destination: targetLabel(target, labels, mailStatusDestinations, c("customCategoryFallback")) })}</strong>
    {target.kind === "category" ? <span>{target.workflowView ? c("moveTo", { destination: targetLabel({ kind: "workflow", view: target.workflowView }, labels, mailStatusDestinations, c("customCategoryFallback")) }) : c("keepWorkflow")}</span> : null}
  </div>;
}
function RulePresentation({ draft, labels, mailStatusDestinations, copy: c }: { draft: RuleDraft; labels: EmailLabelSummary[]; mailStatusDestinations: Array<{ view: MailStatus; name: string }>; copy: ReturnType<typeof useTranslations> }) {
  const accountNames = useContext(AccountNamesContext);
  const names = { ...rulePresentationNames(draft, labels, mailStatusDestinations, c("customCategoryFallback")), displayValue: (condition: RuleCondition) => conditionDisplayValue(condition, accountNames) };
  const plain = plainRuleDescription(draft, names, c);
  const formula = mathematicalRuleDescription(draft, names);
  return <div className="om-rule-presentation">
    <p className="om-rule-plain">{plain.split(/(“[^”]*”)/g).map((part, index) => part.startsWith("“") ? <strong key={index}>{part.slice(1, -1)}</strong> : part)}</p>
    <details className="om-rule-logic">
      <summary>{c("ruleLogic")}</summary>
      <p className="om-rule-formula" aria-label={plain}>{formula}</p>
      <p className="om-hint">{[formula.includes("∧") ? c("ruleLogicAnd") : "", formula.includes("∨") ? c("ruleLogicOr") : "", c("ruleLogicThen")].filter(Boolean).join(" · ")}</p>
      <p className="om-hint">{c("ruleLogicFields")}</p>
    </details>
  </div>;
}
function rulePresentationNames(draft: RuleDraft, labels: EmailLabelSummary[], mailStatusDestinations: Array<{ view: MailStatus; name: string }>, fallback: string) {
  return {
    category: draft.target.kind === "category" || draft.target.kind === "exclude_category" ? targetLabel(draft.target, labels, mailStatusDestinations, fallback) : "",
    workflow: draft.target.kind === "category" && draft.target.workflowView ? targetLabel({ kind: "workflow", view: draft.target.workflowView }, labels, mailStatusDestinations, fallback) : targetLabel(draft.target, labels, mailStatusDestinations, fallback),
    scope: draft.scopeLabelId ? labels.find(label => label.id === draft.scopeLabelId)?.name ?? fallback : undefined
  };
}
function RuleGroupEditor({ copy: c, groups, onGroups, allowMeaning }: { copy: ReturnType<typeof useTranslations>; groups: EmailTriageRuleConditionGroup[]; onGroups: (groups: EmailTriageRuleConditionGroup[]) => void; allowMeaning?: boolean }) {
  const ai = useAiCapabilities();
  const meaningAvailable = allowMeaning ?? ai?.available !== false;
  const accountNames = useContext(AccountNamesContext);
  function updateCondition(groupIndex: number, conditionIndex: number, patch: Partial<EmailTriageRuleConditionGroup["conditions"][number]>) {
    onGroups(groups.map((group, index) => index === groupIndex ? { conditions: group.conditions.map((condition, childIndex) => childIndex === conditionIndex ? { ...condition, ...patch } : condition) } : group));
  }
  function removeCondition(groupIndex: number, conditionIndex: number) {
    onGroups(groups.map((group, index) => index === groupIndex ? { conditions: group.conditions.filter((_, childIndex) => childIndex !== conditionIndex) } : group));
  }
  function moveCondition(groupIndex: number, conditionIndex: number, nextGroupIndex: number) {
    if (groupIndex === nextGroupIndex || groups[nextGroupIndex].conditions.length >= 4) return;
    const condition = groups[groupIndex].conditions[conditionIndex];
    const next = groups.map((group) => ({ conditions: [...group.conditions] }));
    next[groupIndex].conditions.splice(conditionIndex, 1);
    next[nextGroupIndex].conditions.push(condition);
    onGroups(next.filter((group) => group.conditions.length > 0));
  }
  const matchTypes = c.raw("matchTypes") as Record<EmailTriageRuleMatchType, string>;
  const matchTypeHints = c.raw("matchTypeHints") as Record<EmailTriageRuleMatchType, string>;
  const matchTypeExamples = c.raw("matchTypeExamples") as Record<EmailTriageRuleMatchType, string>;
  return <div className="om-rule-editor">
    {groups.map((group, groupIndex) => <div key={groupIndex}>
      {groupIndex > 0 ? <div className="om-rule-or-divider"><span>{c("orLabel")}</span></div> : null}
      <fieldset className="om-rule-group">
        <legend>{c("matchGroup", { number: groupIndex + 1 })}</legend>
        {group.conditions.map((condition, conditionIndex) => <div className="om-rule-condition-row" key={conditionIndex}>
          {conditionIndex > 0 ? <span className="om-rule-and-label">{c("andLabel")}</span> : null}
          <label className="om-field"><span className="om-label">{c("condition")}</span><select className="om-input" value={condition.matchType} onChange={(event) => { const matchType = event.target.value as EmailTriageRuleMatchType; updateCondition(groupIndex, conditionIndex, { matchType, matchValue: matchType === "has_attachment" ? "yes" : matchType === "account" || condition.matchType === "account" || condition.matchType === "has_attachment" ? "" : condition.matchValue, negated: matchType === "semantic_matches" ? false : condition.negated }); }}>{Object.entries(matchTypes).filter(([value]) => value !== "semantic_matches" || meaningAvailable || condition.matchType === value).map(([value, label]) => <option key={value} value={value}>{label as string}</option>)}</select></label>
          {condition.matchType === "semantic_matches"
            ? <label className="om-field om-rule-meaning"><span className="om-label">{c("describeMatch")}</span><textarea className="om-input" rows={3} maxLength={300} value={condition.matchValue} onChange={event => updateCondition(groupIndex, conditionIndex, { matchValue: event.target.value })} placeholder={c("categoryDefinitionExample")} /></label>
            : condition.matchType === "has_attachment" ? <span aria-hidden="true" /> : condition.matchType === "account"
            ? <label className="om-field"><span className="om-label">{c("value")}</span><select className="om-input" value={condition.matchValue} onChange={(event) => updateCondition(groupIndex, conditionIndex, { matchValue: event.target.value })}><option value="">{c("chooseAccount")}</option>{Object.entries(accountNames).map(([id, email]) => <option key={id} value={id}>{email}</option>)}</select></label>
            : <label className="om-field"><span className="om-label">{c("value")}</span><input className="om-input" value={condition.matchValue} onChange={(event) => updateCondition(groupIndex, conditionIndex, { matchValue: event.target.value })} placeholder={matchTypeExamples[condition.matchType]} /></label>}
          {condition.matchType === "semantic_matches" ? null : <label className="om-rule-except" title={c("exceptWhenHint")}><input type="checkbox" checked={Boolean(condition.negated)} onChange={(event) => updateCondition(groupIndex, conditionIndex, { negated: event.target.checked })} /> {c("exceptWhen")}</label>}
          {groups.length > 1 ? <label className="om-field om-rule-group-select"><span className="om-label">{c("matchGroup", { number: "" })}</span><select className="om-input" value={groupIndex} onChange={(event) => moveCondition(groupIndex, conditionIndex, Number(event.target.value))}>{groups.map((_, optionIndex) => <option key={optionIndex} value={optionIndex}>{optionIndex + 1}</option>)}</select></label> : null}
          <button type="button" className="om-icon-button" aria-label={c("removeCondition")} disabled={group.conditions.length === 1} onClick={() => removeCondition(groupIndex, conditionIndex)}><Trash2 size={16} /></button>
          {condition.matchType !== "semantic_matches" ? <p className="om-hint">{matchTypeHints[condition.matchType]}</p> : null}
        </div>)}
        <div className="om-actions-row">
          <button type="button" className="om-button om-button-secondary" disabled={group.conditions.length >= 4} onClick={() => onGroups(groups.map((candidate, index) => index === groupIndex ? { conditions: [...candidate.conditions, { matchType: "subject_contains", matchValue: "" }] } : candidate))}><Plus size={15} /> {c("addCondition")}</button>
          {groups.length > 1 ? <button type="button" className="om-button om-button-secondary" onClick={() => onGroups(groups.filter((_, index) => index !== groupIndex))}>{c("removeGroup")}</button> : null}
        </div>
      </fieldset>
    </div>)}
    <button type="button" className="om-button om-button-secondary" disabled={groups.length >= 3} onClick={() => onGroups([...groups, { conditions: [{ matchType: "subject_contains", matchValue: "" }] }])}><Plus size={15} /> {c("addOrGroup")}</button>
  </div>;
}
function RuleRow({ rule, categoryLabels, labels, mailStatusDestinations, customCategoryFallback, enabledLabel, disabledLabel, t, onOpen }: { rule: ManagedRule; categoryLabels: EmailLabelSummary[]; labels: Record<EmailTriageRuleMatchType, string>; mailStatusDestinations: Array<{ view: MailStatus; name: string }>; customCategoryFallback: string; enabledLabel: string; disabledLabel: string; t: ReturnType<typeof useTranslations>; onOpen: () => void }) {
  const firstGroup = rule.groups[0];
  const accountNames = useContext(AccountNamesContext);
  const summary = firstGroup.conditions.map((condition) => {
    const value = conditionDisplayValue(condition, accountNames);
    const text = value ? `${labels[condition.matchType]} “${value}”` : labels[condition.matchType];
    return condition.negated ? `${t("exceptWhen")}: ${text}` : text;
  }).join(t("ruleSummaryAnd"));
  const destination = targetLabel(rule.target, categoryLabels, mailStatusDestinations, customCategoryFallback);
  const action = rule.target.kind === "category" ? t("addToCategory", { category: destination }) : isExclusionTarget(rule.target) ? t("keepOutOf", { destination }) : destination;
  const workflow = rule.target.kind === "category" && rule.target.workflowView
    ? ` → ${targetLabel({ kind: "workflow", view: rule.target.workflowView }, categoryLabels, mailStatusDestinations, customCategoryFallback)}` : "";
  const scope = rule.scopeLabelId ? t("ruleRowWithin", { category: categoryLabels.find((label) => label.id === rule.scopeLabelId)?.name ?? customCategoryFallback }) + " → " : "";
  return (
    <button type="button" className="om-rule-row" onClick={onOpen}>
      <span><strong>{summary}{rule.groups.length > 1 ? t("ruleSummarySeparator") + (rule.groups.length - 1) + ")" : ""}</strong><small>{scope}{action}{workflow} · {t("ruleRowMatches", { count: rule.matchCount })}</small></span>
      <span className={`om-badge ${rule.enabled ? "om-badge-green" : "om-badge-muted"}`}>{rule.enabled ? enabledLabel : disabledLabel}</span>
      <ChevronRight size={17} />
    </button>
  );
}
function CategoryManagerSkeleton({ label }: { label: string }) {
  return <div className="om-category-manager-skeleton" aria-busy="true" aria-label={label}>{[0, 1, 2, 3, 4].map((item) => <span key={item} />)}<p className="quiet">{label}</p></div>;
}
function ruleDraftFor(ruleKey: string | null, categoryKey: string | null, rules: ManagedRule[], labels: EmailLabelSummary[]): RuleDraft | null {
  if (!ruleKey) return null;
  const selectedRule = ruleKey === "new" ? undefined : rules.find((rule) => rule.id === ruleKey);
  if (selectedRule && selectedRule.target.kind !== "priority" && selectedRule.target.kind !== "protection") {
    return {
      groups: selectedRule.groups,
      target: selectedRule.target,
      scopeLabelId: selectedRule.scopeLabelId,
      originalIntent: selectedRule.originalIntent
    };
  }
  if (ruleKey !== "new") return null;
  return {
    groups: [{ conditions: [{ matchType: "subject_contains", matchValue: "" }] }],
    target: targetFromCategoryKey(categoryKey, labels)
  };
}
function targetFromCategoryKey(categoryKey: string | null, labels: EmailLabelSummary[]): EmailTriageRuleTarget {
  const workflow = categoryKey?.startsWith("workflow:") ? categoryKey.slice("workflow:".length) : null;
  if (workflow === "suggestions" || workflow === "important" || workflow === "waiting" || workflow === "fyi" || workflow === "done" || workflow === "spam" || workflow === "trash") {
    return { kind: "workflow", view: workflow };
  }
  if (categoryKey?.startsWith("custom:")) return { kind: "category", labelId: categoryKey.slice("custom:".length) };
  return labels[0] ? { kind: "category", labelId: labels[0].id } : { kind: "workflow", view: "suggestions" };
}
function sameTarget(left: EmailTriageRuleTarget, right: EmailTriageRuleTarget) {
  return targetKey(left) === targetKey(right);
}
function visibleRuleWorkflow(view: MailStatus) {
  return view === "waiting" ? "fyi" : view;
}
function targetKey(target: EmailTriageRuleTarget) {
  if (target.kind === "workflow") return `workflow:${visibleRuleWorkflow(target.view)}`;
  if (target.kind === "category") return `category:${target.labelId}`;
  if (target.kind === "priority") return `priority:${target.priority}`;
  if (target.kind === "exclude_workflow") return `exclude_workflow:${visibleRuleWorkflow(target.view)}`;
  if (target.kind === "exclude_category") return `exclude_category:${target.labelId}`;
  return `protection:${target.protection}`;
}
function parseTargetKey(value: string): EmailTriageRuleTarget {
  const [kind, id] = value.split(":", 2);
  if (kind === "workflow") return { kind: "workflow", view: id as MailStatus };
  if (kind === "category") return { kind: "category", labelId: id };
  if (kind === "exclude_workflow" && isExcludableMailStatus(id)) return { kind: "exclude_workflow", view: id };
  if (kind === "exclude_category") return { kind: "exclude_category", labelId: id };
  return { kind: "workflow", view: "suggestions" };
}
function targetLabel(
  target: EmailTriageRuleTarget,
  labels: EmailLabelSummary[],
  mailStatusDestinations: Array<{ view: MailStatus; name: string }>,
  customCategoryFallback: string
) {
  if (target.kind === "workflow" || target.kind === "exclude_workflow") return mailStatusDestinations.find((destination) => destination.view === visibleRuleWorkflow(target.view))?.name ?? visibleRuleWorkflow(target.view);
  if (target.kind === "category" || target.kind === "exclude_category") return labels.find((label) => label.id === target.labelId)?.name ?? customCategoryFallback;
  return "";
}
function categoryName(
  categoryKey: string,
  labels: EmailLabelSummary[],
  mailStatusDestinations: Array<{ view: MailStatus; name: string }>,
  categoryFallback: string
) {
  if (categoryKey.startsWith("workflow:")) return mailStatusDestinations.find((destination) => destination.view === categoryKey.slice("workflow:".length))?.name ?? categoryFallback;
  return labels.find((label) => label.id === categoryKey.slice("custom:".length))?.name ?? categoryFallback;
}
function validateRuleProposal(proposal: EmailTriageRuleProposal) {
  if (!Array.isArray(proposal.groups) || proposal.groups.length > 3) return "The proposed rule has unsupported OR logic.";
  for (const group of proposal.groups) {
    if (!Array.isArray(group.conditions) || group.conditions.length < 1 || group.conditions.length > 4) return "The proposed rule has unsupported AND logic.";
    for (const condition of group.conditions) {
      if (!Object.prototype.hasOwnProperty.call(matchTypeLabels, condition.matchType) || !condition.matchValue?.trim()) return "The proposed rule contains an unsupported condition.";
    }
  }
  return undefined;
}
function belongsToCategory(rule: ManagedRule, labelId: string | undefined) {
  return Boolean(labelId && (rule.scopeLabelId === labelId || ((rule.target.kind === "category" || rule.target.kind === "exclude_category") && rule.target.labelId === labelId)));
}
