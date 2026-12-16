"use client";
import { useLayoutEffect } from "react";
import React, { useId, useRef, useState } from "react";
import type { EmailRecipientSuggestion } from "@/lib/types";
import { validateRecipientAddresses } from "@/lib/email-draft-recipients";
import { localizedCopy } from "@/lib/preferences";
export type ComposeRecipient = { email: string; displayName?: string };
export function toComposeRecipients(emails: string[]) {
  const seen = new Set<string>();
  return emails.flatMap((raw) => {
    const match = raw.trim().match(/^(.*?)\s*<([^>]+)>$/u);
    const email = (match?.[2] ?? raw).trim().toLowerCase();
    if (!isValidComposeEmail(email) || seen.has(email)) return [];
    seen.add(email);
    const displayName = match?.[1]?.trim().replace(/^"(.*)"$/u, "$1");
    return [displayName ? { email, displayName } : { email }];
  });
}
function splitTypedRecipients(value: string) {
  // Keep delimiters inside quoted display names, as in "Last, First" <email>.
  return value.split(/[;,](?=(?:[^"]*"[^"]*")*[^"]*$)/u).flatMap((part) => {
    const trimmed = part.trim();
    if (!trimmed) return [];
    return trimmed.includes("<") ? [trimmed] : trimmed.split(/\s+/u);
  });
}
export function mergeComposeRecipients(...groups: ComposeRecipient[][]) {
  const seen = new Set<string>();
  return groups.flatMap((group) =>
    group.filter((recipient) => {
      if (seen.has(recipient.email)) return false;
      seen.add(recipient.email);
      return true;
    }),
  );
}
export function RecipientInput({
  label,
  visibleLabel = label,
  recipients,
  onChange,
  suggestions,
  onSearch,
  maxRecipients,
  placeholder,
  disabled = false,
  flushRef,
  locale,
}: {
  label: string;
  visibleLabel?: string;
  recipients: ComposeRecipient[];
  onChange: (recipients: ComposeRecipient[]) => void;
  suggestions: EmailRecipientSuggestion[];
  onSearch: (query: string) => void;
  maxRecipients?: number;
  placeholder?: string;
  disabled?: boolean;
  flushRef?: React.MutableRefObject<(() => ComposeRecipient[]) | null>;
  /** Interface locale for validation messages; English when left out. */
  locale?: string;
}) {
  const [query, setQuery] = useState("");
  const queryRef = useRef("");
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [hasNavigatedSuggestions, setHasNavigatedSuggestions] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const searchQuery = query.trim().toLocaleLowerCase();
  const rank = (suggestion: EmailRecipientSuggestion) => {
    const name = suggestion.displayName?.toLocaleLowerCase() ?? "";
    if (name.startsWith(searchQuery)) return 0;
    if (suggestion.email.toLocaleLowerCase().startsWith(searchQuery)) return 1;
    return name.includes(searchQuery) ? 2 : 3;
  };
  const available = suggestions.filter(
    (suggestion) =>
      Boolean(searchQuery) &&
      `${suggestion.displayName ?? ""} ${suggestion.email}`.toLocaleLowerCase().includes(searchQuery) &&
      !recipients.some(
        (recipient) =>
          recipient.email.toLowerCase() === suggestion.email.toLowerCase(),
      ),
  ).sort((left, right) => rank(left) - rank(right)).slice(0, 8);
  const selectedIndex = Math.min(activeIndex, available.length - 1);
  const canAdd =
    maxRecipients === undefined || recipients.length < maxRecipients;
  const listId = useId();
  const recipientsRef = useRef(recipients);
  useLayoutEffect(() => { recipientsRef.current = recipients; });

  function displayNameFor(recipient: ComposeRecipient) {
    return recipient.displayName ?? suggestions.find(
      (suggestion) => suggestion.email.toLowerCase() === recipient.email.toLowerCase() && suggestion.displayName,
    )?.displayName;
  }

  function commit(next: ComposeRecipient[]) {
    recipientsRef.current = next;
    onChange(next);
    queryRef.current = "";
    setError(null);
    setQuery("");
    setOpen(false);
    setActiveIndex(0);
    setHasNavigatedSuggestions(false);
  }

  function add(recipient: ComposeRecipient) {
    if (!canAdd || disabled) return;
    commit(mergeComposeRecipients(recipientsRef.current, [{
      ...recipient,
      email: recipient.email.toLowerCase(),
    }]));
  }

  function flush(): ComposeRecipient[] {
    if (!queryRef.current.trim()) return recipientsRef.current;
    let tooMany = false;
    try {
      const values = splitTypedRecipients(queryRef.current);
      validateRecipientAddresses(values, label);
      const typed = toComposeRecipients(values).map((recipient) => ({
        ...recipient,
        displayName: displayNameFor(recipient),
      }));
      const next = mergeComposeRecipients(recipientsRef.current, typed);
      if (maxRecipients !== undefined && next.length > maxRecipients) { tooMany = true; throw new Error(`Too many ${label} recipients.`); }
      commit(next);
      return next;
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : "Invalid email address.";
      // The validator names the bad entry after "email address: "; keep it in every language.
      const invalid = message.match(/email address: (.+)$/u)?.[1];
      const shown = tooMany
        ? localizedCopy(locale, message, `“${label}”的收件人太多。`, `「${label}」の宛先が多すぎます。`)
        : invalid
          ? localizedCopy(locale, message, `“${label}”中的邮箱地址无效：${invalid}`, `「${label}」のメールアドレスが無効です: ${invalid}`)
          : localizedCopy(locale, message, `“${label}”中有无效的邮箱地址。`, `「${label}」に無効なメールアドレスがあります。`);
      setError(shown);
      // Callers show the thrown message too (saving or sending a draft), so it carries the same language.
      throw shown === message ? failure : new Error(shown);
    }
  }
  useLayoutEffect(() => {
    if (!flushRef) return;
    flushRef.current = flush;
    return () => { flushRef.current = null; };
  });
  function addTyped() {
    try { flush(); } catch { /* Keep invalid text visible for correction. */ }
  }

  return (
    <div className="om-recipient-field">
      <span>{visibleLabel}</span>
      <div
        className="om-recipient-control"
        onMouseDown={(event) => {
          if (event.target !== event.currentTarget || !canAdd) return;
          event.preventDefault();
          inputRef.current?.focus();
        }}
      >
        {recipients.map((recipient) => {
          const displayName = displayNameFor(recipient);
          return (
            <span
              className="om-recipient-chip"
              key={recipient.email}
              title={
                displayName
                  ? `${displayName} <${recipient.email}>`
                  : recipient.email
              }
            >
              <span>{displayName ?? recipient.email}</span>
              <button
                type="button"
                aria-label={localizedCopy(locale, `Remove ${displayName ?? recipient.email}`, `移除 ${displayName ?? recipient.email}`, `${displayName ?? recipient.email} を削除`)}
                disabled={disabled}
                onClick={() =>
                  onChange(
                    recipients.filter((item) => item.email !== recipient.email),
                  )
                }
              >
                ×
              </button>
            </span>
          );
        })}
        {canAdd ? (
          <input
            ref={inputRef}
            disabled={disabled}
            aria-invalid={Boolean(error)}
            role="combobox"
            aria-label={label}
            aria-autocomplete="list"
            autoComplete="off"
            aria-controls={open && available.length ? listId : undefined}
            aria-expanded={open && available.length > 0}
            aria-activedescendant={open && selectedIndex >= 0 ? listId + "-" + selectedIndex : undefined}
            value={query}
            placeholder={recipients.length ? undefined : placeholder}
            onFocus={() => {
              setOpen(true);
              setHasNavigatedSuggestions(false);
              onSearch(query);
            }}
            onBlur={() => {
              // Draft actions flush pending text themselves, after the click lands.
              // Other composers retain delayed blur commits to avoid moving actions.
              if (flushRef) setOpen(false);
              else window.setTimeout(() => { addTyped(); setOpen(false); }, 120);
            }}
            onChange={(event) => {
              const next = event.target.value;
              queryRef.current = next;
              setQuery(next);
              setError(null);
              setOpen(true);
              setActiveIndex(0);
              setHasNavigatedSuggestions(false);
              onSearch(next.replace(/[;,]$/u, ""));
              if (/[;,]$/u.test(next) || (/\s$/u.test(next) && isValidComposeEmail(next.trim()))) {
                addTyped();
              }
            }}
            onPaste={(event) => {
              const pasted = event.clipboardData.getData("text").replace(/\r\n|[\r\n]/gu, ",");
              if (!pasted.includes("@")) return;
              event.preventDefault();
              const { value, selectionStart, selectionEnd } = event.currentTarget;
              const next = value.slice(0, selectionStart ?? value.length) + pasted + value.slice(selectionEnd ?? value.length);
              queryRef.current = next;
              setQuery(next);
              addTyped();
            }}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown" && available.length) {
                event.preventDefault();
                setOpen(true);
                setActiveIndex((current) =>
                  Math.min(current + 1, available.length - 1),
                );
                setHasNavigatedSuggestions(true);
              } else if (event.key === "ArrowUp" && available.length) {
                event.preventDefault();
                setOpen(true);
                setActiveIndex((current) => Math.max(current - 1, 0));
                setHasNavigatedSuggestions(true);
              } else if (event.key === "Enter") {
                if (!query.trim()) return;
                event.preventDefault();
                const selected = open ? available[selectedIndex] : undefined;
                if (selected && (hasNavigatedSuggestions || (!isValidComposeEmail(query.trim()) && !/[<>,;]/u.test(query)))) {
                  add({ email: selected.email, displayName: selected.displayName });
                } else {
                  addTyped();
                }
              } else if (event.key === "Escape") {
                setOpen(false);
                setHasNavigatedSuggestions(false);
              } else if (
                event.key === "Backspace" &&
                !query &&
                recipients.length
              )
                onChange(recipients.slice(0, -1));
            }}
          />
        ) : null}
        {open && available.length ? (
          <div
            id={listId}
            className="om-recipient-suggestions"
            role="listbox"
            aria-label={localizedCopy(locale, `${label} suggestions`, `${label}建议`, `${label}の候補`)}
          >
            {available.map((suggestion, index) => (
              <button
                type="button"
                role="option"
                id={listId + "-" + index}
                aria-selected={index === selectedIndex}
                className={index === selectedIndex ? "is-active" : undefined}
                key={suggestion.email}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  add({
                    email: suggestion.email,
                    displayName: suggestion.displayName,
                  });
                }}
              >
                <span className="om-recipient-initials">
                  {recipientInitials(suggestion)}
                </span>
                <span>
                  <strong>{suggestion.displayName ?? suggestion.email}</strong>
                  {suggestion.displayName ? (
                    <small>{suggestion.email}</small>
                  ) : null}
                </span>
              </button>
            ))}
          </div>
        ) : null}
      </div>
      {error ? <small role="alert">{error}</small> : null}
    </div>
  );
}
function recipientInitials(suggestion: EmailRecipientSuggestion) {
  const source = suggestion.displayName ?? suggestion.email;
  return source
    .split(/\s+/u)
    .map((part) => part[0] ?? "")
    .join("")
    .slice(0, 2)
    .toUpperCase();
}
function isValidComposeEmail(value: string) {
  return /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/u.test(value);
}
