"use client";
import { Square, SquareCheck, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import type { SenderImageException } from "@/lib/email-types";
import { useProductTransport } from "@/lib/product-transport/context";
export function SenderImageExceptions() {
  const t = useTranslations("senderImageExceptions");
  const { email: { listSenderImageExceptions: list, removeSenderImageExceptions: remove } } = useProductTransport();
  const [senders, setSenders] = useState<SenderImageException[]>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("recent");
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  const [removing, setRemoving] = useState(false);
  const [removeError, setRemoveError] = useState<string>();
  const [status, setStatus] = useState<string>();
  const anchor = useRef<string | undefined>(undefined);
  const heading = useRef<HTMLHeadingElement>(null);
  const loadError = t("loadError");

  useEffect(() => {
    if (!list) return;
    const controller = new AbortController();
    list(loadError, { signal: controller.signal }).then(found => {
      if (!controller.signal.aborted) setSenders(found);
    }).catch(() => {
      if (!controller.signal.aborted) setLoadFailed(true);
    });
    return () => controller.abort();
  }, [attempt, list, loadError]);

  if (!list || !remove) return null;
  const needle = query.trim().toLowerCase();
  const visible = (senders ?? []).filter(({ address }) => address.toLowerCase().includes(needle));
  visible.sort((left, right) => {
    const byDate = sort === "recent" ? (Date.parse(right.addedAt ?? "") || 0) - (Date.parse(left.addedAt ?? "") || 0) : 0;
    return byDate || left.address.localeCompare(right.address);
  });

  function selectSender(address: string, extend: boolean) {
    const start = extend ? visible.findIndex(entry => entry.address === anchor.current) : -1;
    if (start !== -1) {
      const end = visible.findIndex(entry => entry.address === address);
      const range = visible.slice(Math.min(start, end), Math.max(start, end) + 1);
      setSelected(current => new Set([...current, ...range.map(entry => entry.address)]));
      return;
    }
    anchor.current = address;
    setSelected(current => {
      const next = new Set(current);
      if (next.has(address)) next.delete(address);
      else next.add(address);
      return next;
    });
  }

  async function removeExceptions(addresses: string[]) {
    if (!remove || removing || !addresses.length) return;
    const count = addresses.length;
    const sender = addresses[0];
    const fallback = count === 1 ? t("removeError", { sender }) : t("removeSelectedError");
    setRemoving(true);
    setRemoveError(undefined);
    setStatus(undefined);
    try {
      await remove(addresses, fallback);
      const removed = new Set(addresses);
      setSenders(current => current?.filter(entry => !removed.has(entry.address)));
      setSelected(current => new Set([...current].filter(address => !removed.has(address))));
      if (anchor.current && removed.has(anchor.current)) anchor.current = undefined;
      setStatus(count === 1 ? t("removed", { sender }) : t("removedSelected", { count }));
      heading.current?.focus();
    } catch {
      setRemoveError(fallback);
    } finally {
      setRemoving(false);
    }
  }

  return (
    <section className="om-card" aria-labelledby="sender-image-exceptions-title">
      <h3 ref={heading} tabIndex={-1} id="sender-image-exceptions-title" className="om-section-title">{t("title")}</h3>
      <p className="om-hint">{t("description")}</p>
      {loadFailed ? (
        <div>
          <p role="alert">{loadError}</p>
          <button type="button" className="om-button om-button-secondary" onClick={() => {
            setLoadFailed(false);
            setAttempt(value => value + 1);
          }}>{t("retry")}</button>
        </div>
      ) : senders === undefined ? <p role="status" className="om-hint">{t("loading")}</p>
        : senders.length === 0 ? <p className="om-hint">{t("empty")}</p>
        : (
          <>
            <div className="sender-image-exceptions-toolbar">
              <input type="search" className="om-input" aria-label={t("search")} placeholder={t("search")}
                disabled={removing} value={query} onChange={event => {
                  setQuery(event.target.value);
                  setSelected(new Set());
                  anchor.current = undefined;
                }} />
              <select className="om-select" aria-label={t("sort")} value={sort} disabled={removing}
                onChange={event => {
                  setSort(event.target.value);
                  anchor.current = undefined;
                }}>
                <option value="recent">{t("recent")}</option>
                <option value="address">{t("alphabetical")}</option>
              </select>
              {selected.size ? (
                <button type="button" className="om-button om-button-secondary" disabled={removing}
                  onClick={() => void removeExceptions([...selected])}>
                  {removing ? t("removing") : t("removeSelected", { count: selected.size })}
                </button>
              ) : null}
            </div>
            {visible.length ? (
              <ul role="list" className="sender-image-exceptions-list">
                {visible.map(({ address }) => {
                  const checked = selected.has(address);
                  const SelectionIcon = checked ? SquareCheck : Square;
                  return (
                    <li key={address} className="sender-image-exception-row" data-selected={checked || undefined}>
                      <button type="button" role="checkbox" aria-checked={checked} aria-label={t("selectSender", { sender: address })}
                        className="sender-image-exception-select" disabled={removing}
                        onClick={event => selectSender(address, event.shiftKey)}>
                        <SelectionIcon size={16} aria-hidden="true" />
                        <span>{address}</span>
                      </button>
                      <button type="button" className="om-icon-button sender-image-exception-remove" disabled={removing}
                        aria-label={t("removeFor", { sender: address })} title={t("remove")}
                        onClick={() => void removeExceptions([address])}>
                        <Trash2 size={15} aria-hidden="true" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : <p className="om-hint" role="status">{t("noMatches")}</p>}
          </>
        )}
      {removeError ? <p role="alert">{removeError}</p> : null}
      {status ? <p role="status">{status}</p> : null}
    </section>
  );
}
