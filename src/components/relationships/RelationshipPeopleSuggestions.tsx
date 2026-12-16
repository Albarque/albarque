"use client";
import { useBrowserState } from "@/lib/use-render-inputs";
import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ChevronDown, ChevronRight, Undo2, UserPlus, X } from "lucide-react";
import { useProductTransport } from "@/lib/product-transport/context";
import { navigateClient } from "@/lib/client-navigation";
import { contextualReviewChangedEvent } from "@/lib/contextual-review-events";
import type { PersonSuggestion } from "@/lib/relationship-people-suggestions";
import type { WorkspaceContact } from "@/lib/types";
import { relationshipInitials } from "./RelationshipAvatar";
const COLLAPSED_KEY = "albarque.relationships.suggestionsCollapsed";
const FIRST_ROWS = 8;
function readCollapsed() {
  try { return window.localStorage.getItem(COLLAPSED_KEY) === "1"; } catch { return false; }
}
function shortDate(value: string, locale: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return new Intl.DateTimeFormat(locale, sameYear ? { month: "short", day: "numeric" } : { year: "numeric", month: "short", day: "numeric" }).format(date);
}
/**
 * People the owner writes to, offered for the owner to add as Relationships. Nothing is saved
 * until the owner ticks people and presses Add; "Not a relationship" stops a suggestion for good.
 */
type NameMatch = { email: string; name: string; contactId: string; contactLabel: string };
export function RelationshipPeopleSuggestions({ onAdded, onRemoved, hidden = false }: {
  onAdded: (contacts: WorkspaceContact[]) => void;
  onRemoved: (contactIds: string[]) => void;
  /** Kept mounted while the directory is filtered, so a pending Undo survives a search. */
  hidden?: boolean;
}) {
  const { relationships } = useProductTransport();
  const t = useTranslations("route.relationships.suggestions");
  const locale = useLocale();
  const [suggestions, setSuggestions] = useState<PersonSuggestion[]>([]);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [collapsed, setCollapsed] = useBrowserState(false, readCollapsed);
  const [showAll, setShowAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [lastAdd, setLastAdd] = useState<{ token: string; contactIds: string[]; count: number }>();
  const [nameMatches, setNameMatches] = useState<NameMatch[]>([]);

  // Suggestions are optional, so a failed first load stays quiet; a failed reload after
  // Undo says so, because the people taken back would otherwise just be missing.
  const load = (signal?: AbortSignal, report = false) => relationships.suggestions.list(signal)
    .then(result => { if (!signal?.aborted) setSuggestions(result.suggestions ?? []); })
    .catch(() => {
      if (report && !signal?.aborted) setError(t("reloadError"));
    });

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [relationships]);

  if (hidden || (!suggestions.length && !lastAdd && !error)) return null;

  const toggleCollapsed = () => {
    const next = !collapsed;
    setCollapsed(next);
    try { window.localStorage.setItem(COLLAPSED_KEY, next ? "1" : "0"); } catch { /* per-device preference only */ }
  };
  const visible = showAll ? suggestions : suggestions.slice(0, FIRST_ROWS);
  const allPicked = suggestions.every(person => picked.has(person.email));
  const toggle = (email: string) => setPicked(current => {
    const next = new Set(current);
    if (next.has(email)) next.delete(email); else next.add(email);
    return next;
  });

  async function decide(body: { add?: Array<{ email: string; name: string }>; dismiss?: string[] }) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await relationships.suggestions.decide(body);
      const held = new Set((result.nameMatches ?? []).map(match => match.email));
      const done = new Set([...(body.add ?? []).map(person => person.email).filter(email => !held.has(email)), ...(body.dismiss ?? [])]);
      setSuggestions(current => current.filter(person => !done.has(person.email)));
      setPicked(current => new Set([...current].filter(email => !done.has(email))));
      if (body.add?.length) {
        setNameMatches(result.nameMatches ?? []);
        const contacts = result.contacts ?? [];
        if (contacts.length) {
          onAdded(contacts);
          // The directory reloads linked mail so new cards show their latest interaction.
          window.dispatchEvent(new Event(contextualReviewChangedEvent));
        }
        // An add that saved nobody (only same-name matches) keeps the previous Undo.
        if (result.undoToken && contacts.length) setLastAdd({ token: result.undoToken, contactIds: contacts.map(contact => contact.id), count: contacts.length });
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("saveError"));
    } finally {
      setBusy(false);
    }
  }

  async function undo() {
    if (busy || !lastAdd) return;
    setBusy(true);
    setError("");
    try {
      const result = await relationships.suggestions.decide({ undo: lastAdd.token });
      setLastAdd(undefined);
      if (result.undone === false && result.reason === "changed") {
        setError(t("undoChanged"));
        return;
      }
      onRemoved(lastAdd.contactIds);
      window.dispatchEvent(new Event(contextualReviewChangedEvent));
      await load(undefined, true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("saveError"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="om-people-suggestions" aria-label={t("title")} data-collapsed={collapsed ? "true" : undefined}>
      <header className="om-people-suggestions-head">
        <button type="button" className="om-people-suggestions-toggle" aria-expanded={!collapsed} onClick={toggleCollapsed}>
          {collapsed ? <ChevronRight size={16} aria-hidden="true" /> : <ChevronDown size={16} aria-hidden="true" />}
          <strong>{t("title")}</strong>
          <span className="om-people-suggestions-count">{suggestions.length}</span>
        </button>
        {collapsed ? null : <p>{t("description")}</p>}
      </header>
      {collapsed ? null : <>
        {lastAdd ? (
          <p className="om-people-suggestions-notice" role="status">
            <span>{t("added", { count: lastAdd.count })}</span>
            <button type="button" className="om-button om-button-quiet om-button-small" disabled={busy} onClick={() => void undo()}>
              <Undo2 size={14} aria-hidden="true" />{t("undo")}
            </button>
          </p>
        ) : null}
        {nameMatches.map(match => (
          <p key={match.email} className="om-people-suggestions-notice" role="status">
            <span>{t("nameMatch", { name: match.name, saved: match.contactLabel })}</span>
            <button type="button" className="om-button om-button-quiet om-button-small" onClick={() => navigateClient(`/relationships/${encodeURIComponent(match.contactId)}`)}>{t("openSaved", { name: match.contactLabel })}</button>
          </p>
        ))}
        {suggestions.length ? <ul className="om-people-suggestions-list">
          {visible.map(person => {
            const lastAt = shortDate(person.lastAt, locale);
            return (
              <li key={person.email} data-picked={picked.has(person.email) ? "true" : undefined}>
                <label>
                  <input type="checkbox" checked={picked.has(person.email)} onChange={() => toggle(person.email)} disabled={busy} />
                  <span className="om-people-suggestions-avatar" aria-hidden="true">{relationshipInitials(person.name)}</span>
                  <span className="om-people-suggestions-who">
                    <strong>{person.name}</strong>
                    <span>{person.email}</span>
                  </span>
                  <span className="om-people-suggestions-counts">
                    {[t("youWrote", { count: person.sent }), person.received ? t("theyWrote", { count: person.received }) : "", lastAt ? t("last", { date: lastAt }) : ""].filter(Boolean).join(" · ")}
                  </span>
                </label>
                <button type="button" className="om-people-suggestions-dismiss" title={t("dismiss")} aria-label={t("dismissPerson", { name: person.name })} disabled={busy} onClick={() => void decide({ dismiss: [person.email] })}>
                  <X size={15} aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul> : null}
        {error ? <p className="om-people-suggestions-error" role="alert">{error}</p> : null}
        {suggestions.length ? <footer className="om-people-suggestions-foot">
          <div>
            <button type="button" className="om-button om-button-quiet om-button-small" disabled={busy} onClick={() => setPicked(allPicked ? new Set() : new Set(suggestions.map(person => person.email)))}>
              {allPicked ? t("clearAll") : t("selectAll")}
            </button>
            {suggestions.length > FIRST_ROWS ? (
              <button type="button" className="om-button om-button-quiet om-button-small" onClick={() => setShowAll(value => !value)}>
                {showAll ? t("showFewer") : t("showMore", { count: suggestions.length - FIRST_ROWS })}
              </button>
            ) : null}
          </div>
          <button
            type="button"
            className="om-button om-button-primary om-button-small"
            disabled={busy || picked.size === 0}
            onClick={() => void decide({ add: suggestions.filter(person => picked.has(person.email)).map(person => ({ email: person.email, name: person.name })) })}
          >
            <UserPlus size={15} aria-hidden="true" />
            {picked.size ? t("add", { count: picked.size }) : t("addNone")}
          </button>
        </footer> : null}
      </>}
    </section>
  );
}
