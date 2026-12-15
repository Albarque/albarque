"use client";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Check, ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";
export type PickerProvider = { id: string; name: string; local: boolean };
/**
 * One field for choosing the AI provider: it shows the chosen provider, and
 * typing filters the list beneath it (names starting with the text first).
 * "Other address" always closes the list, so an entered address stays
 * reachable whatever is typed. Follows the ARIA combobox pattern: arrows move,
 * Enter picks, Escape puts the field back.
 */
export function AiProviderPicker({ providers, value, customId, disabled, onChange, children }: {
  providers: PickerProvider[];
  value: string;
  customId: string;
  disabled: boolean;
  onChange: (id: string) => void;
  /** Shown under the field, such as the provider's address. */
  children?: ReactNode;
}) {
  const t = useTranslations("aiProviderSettings");
  const id = useId();
  const listId = `${id}-list`;
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  // null while the field shows the chosen provider; the typed text once the person types.
  const [query, setQuery] = useState<string | null>(null);
  const [active, setActive] = useState(0);

  const labelOf = (entry: PickerProvider) => (entry.local ? t("localProvider", { name: entry.name }) : entry.name);
  const chosen = providers.find((entry) => entry.id === value);
  const chosenLabel = value === customId ? t("customProvider") : chosen ? labelOf(chosen) : "";

  const options = useMemo(() => {
    const needle = query?.trim().toLowerCase() ?? "";
    const matches = needle
      ? providers
        .filter((entry) => entry.name.toLowerCase().includes(needle) || entry.id.includes(needle))
        .sort((a, b) => Number(b.name.toLowerCase().startsWith(needle)) - Number(a.name.toLowerCase().startsWith(needle)))
      : providers;
    return [...matches.map((entry) => ({ id: entry.id, label: labelOf(entry) })), { id: customId, label: t("customProvider") }];
    // labelOf only reads t.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [providers, query, customId, t]);
  const noMatch = Boolean(query?.trim()) && options.length === 1;

  // Keep the highlighted option in view while arrowing through a long list.
  useEffect(() => {
    if (!open) return;
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView?.({ block: "nearest" });
  }, [open, active]);

  function show() {
    setOpen(true);
    setActive(Math.max(0, options.findIndex((option) => option.id === value)));
  }
  function close() {
    setOpen(false);
    setQuery(null);
  }
  function pick(id: string) {
    close();
    if (id !== value) onChange(id);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    const last = options.length - 1;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) { show(); return; }
      setActive((current) => event.key === "ArrowDown" ? Math.min(current + 1, last) : Math.max(current - 1, 0));
    } else if (open && (event.key === "Home" || event.key === "End") && query === null) {
      event.preventDefault();
      setActive(event.key === "Home" ? 0 : last);
    } else if (event.key === "Enter" && open) {
      event.preventDefault();
      pick(options[Math.min(active, last)].id);
    } else if (event.key === "Escape" && open) {
      event.preventDefault();
      close();
      inputRef.current?.select();
    }
  }

  return (
    <div className="om-field">
      <label className="om-label" htmlFor={`${id}-input`}>{t("provider")}</label>
      <div className={`om-ai-provider-picker${open ? " is-open" : ""}`}>
        <input
          ref={inputRef}
          id={`${id}-input`}
          className="om-input"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={listId}
          aria-activedescendant={open ? `${id}-option-${active}` : undefined}
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
          value={query ?? chosenLabel}
          placeholder={t("searchPlaceholder")}
          onFocus={(event) => { event.currentTarget.select(); show(); }}
          onClick={() => { if (!open) show(); }}
          onBlur={close}
          onKeyDown={onKeyDown}
          onChange={(event) => { setQuery(event.target.value); setOpen(true); setActive(0); }}
        />
        <button type="button" className="om-ai-provider-toggle" tabIndex={-1} disabled={disabled} aria-label={t("showProviders")}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => { if (open) close(); else { inputRef.current?.focus(); show(); } }}>
          <ChevronDown size={16} aria-hidden="true" />
        </button>
        <ul ref={listRef} id={listId} role="listbox" aria-label={t("providerList")} className="om-ai-provider-list" hidden={!open}>
          {noMatch ? <li className="om-ai-provider-empty" role="presentation">{t("providerNoMatch", { query: query!.trim() })}</li> : null}
          {options.map((option, index) => (
            <li
              key={option.id}
              id={`${id}-option-${index}`}
              data-index={index}
              role="option"
              aria-selected={option.id === value}
              className={[index === active ? "is-active" : "", option.id === customId ? "is-custom" : ""].filter(Boolean).join(" ") || undefined}
              onMouseDown={(event) => event.preventDefault()}
              onMouseMove={() => { if (index !== active) setActive(index); }}
              onClick={() => pick(option.id)}
            >
              <span>{option.label}</span>
              {option.id === value ? <Check size={14} aria-hidden="true" /> : null}
            </li>
          ))}
        </ul>
      </div>
      {children}
    </div>
  );
}
