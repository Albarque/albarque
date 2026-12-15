"use client";
import { useProductTransport } from "@/lib/product-transport/context";
import { useMemo, useRef, useState } from "react";
import { Plus, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { filterRelationshipTagSuggestions, relationshipTagLabel } from "@/lib/relationship-tags";
import type { RelationshipTag } from "@/lib/types";
export function RelationshipTagEditor({
  contactId,
  tags,
  assignedTagIds,
  onChanged,
}: {
  contactId: string;
  tags: RelationshipTag[];
  assignedTagIds: readonly string[];
  onChanged?: () => Promise<void> | void;
}) {
  const { relationships } = useProductTransport();
  const t = useTranslations("route.relationships.tags");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const { matches, canCreate } = useMemo(() => filterRelationshipTagSuggestions(tags, query, assignedTagIds), [tags, query, assignedTagIds]);
  const createLabel = useMemo(() => {
    try { return relationshipTagLabel(query); } catch { return null; }
  }, [query]);
  const assigned = tags.filter(tag => assignedTagIds.includes(tag.id));

  async function perform(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await action();
      await onChanged?.();
      setQuery("");
      setActive(0);
      inputRef.current?.focus();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }

  async function create() {
    let label: string;
    try {
      label = relationshipTagLabel(query);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      return;
    }
    await perform(() => relationships.tags.create(label, contactId));
  }

  return (
    <div className="om-relationship-tag-editor" onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
    }}>
      <div className="om-relationship-tag-editor-current">
        {assigned.map(tag => <span className="om-relationship-tag" key={tag.id}>
          {tag.label}
          <button type="button" disabled={busy} aria-label={t("removeTag", { tag: tag.label })} onClick={() => void perform(() => relationships.tags.remove(contactId, tag.id))}><X size={12} aria-hidden="true" /></button>
        </span>)}
      </div>
      <div className="om-relationship-tag-combobox">
        <input
          ref={inputRef}
          className="om-input"
          role="combobox"
          aria-label={t("editorInput")}
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls="relationship-tag-options"
          aria-activedescendant={open && matches[active] ? `relationship-tag-${matches[active].id}` : undefined}
          placeholder={t("editorPlaceholder")}
          value={query}
          disabled={busy}
          onFocus={() => setOpen(true)}
          onChange={event => { setQuery(event.target.value); setOpen(true); setActive(0); }}
          onKeyDown={event => {
            if (event.key === "Escape") { setOpen(false); return; }
            if (event.key === "ArrowDown") { event.preventDefault(); setOpen(true); setActive(value => Math.min(value + 1, Math.max(0, matches.length - 1))); }
            if (event.key === "ArrowUp") { event.preventDefault(); setActive(value => Math.max(0, value - 1)); }
            if (event.key === "Enter") {
              event.preventDefault();
              if (open && matches[active]) void perform(() => relationships.tags.add(contactId, matches[active].id));
              else if (canCreate && createLabel) void create();
            }
          }}
        />
        {open && (matches.length > 0 || canCreate) ? <div className="om-relationship-tag-options" id="relationship-tag-options" role="listbox">
          {matches.map((tag, index) => <button
            type="button"
            role="option"
            aria-selected={index === active}
            id={`relationship-tag-${tag.id}`}
            key={tag.id}
            disabled={busy}
            onMouseDown={event => event.preventDefault()}
            onClick={() => void perform(() => relationships.tags.add(contactId, tag.id))}
          ><span>{tag.label}</span><small>{t("peopleCount", { count: tag.contactIds.length })}</small></button>)}
          {canCreate && createLabel ? <button type="button" className="om-relationship-tag-create" disabled={busy} onMouseDown={event => event.preventDefault()} onClick={() => void create()}><Plus size={14} aria-hidden="true" />{t("createTag", { tag: createLabel })}</button> : null}
        </div> : null}
      </div>
      {error ? <p role="alert" className="om-relationship-tag-editor-error">{error}</p> : null}
    </div>
  );
}
