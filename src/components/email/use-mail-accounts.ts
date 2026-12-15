"use client";
import { useProductTransport } from "@/lib/product-transport/context";
import { useCallback, useEffect, useState } from "react";
import type { MailAccount, MailProvider, MailProviderAvailability } from "@/lib/email-accounts";
export function useMailAccounts(active = true) {
  const { mailAccounts: mailApi } = useProductTransport();
  const [providers, setProviders] = useState<
    Partial<Record<MailProvider, MailProviderAvailability>>
  >({});
  const [accounts, setAccounts] = useState<MailAccount[]>([]);
  const [primaryAccountId, setPrimaryAccountId] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [independentSmtp, setIndependentSmtp] = useState(false);
  const [additional, setAdditional] = useState(false);
  const [error, setError] = useState(false);
  const refresh = useCallback(async (signal?: AbortSignal) => {
    try {
      const outcome = await mailApi.list(signal);
      if (!outcome.ok) throw new Error();
      const data = outcome.value;
      if (!signal?.aborted) {
        setProviders(data.providers ?? {});
        setAccounts(data.accounts ?? []);
        setPrimaryAccountId(data.primaryAccountId ?? null);
        setEnabled(data.enabled === true);
        setAdditional(data.additionalProviders === true);
        setIndependentSmtp(data.independentSmtp === true);
        setError(false);
        setLoaded(true);
      }
    } catch {
      if (!signal?.aborted) { setError(true); setLoaded(true); }
    }
  }, [mailApi]);
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    void refresh(controller.signal);
    return () => controller.abort();
  }, [refresh, active]);
  const savePrimaryAccount = useCallback(async (accountId: string) => {
    const outcome = await mailApi.setPrimary(accountId);
    if (!outcome.ok) throw new Error(outcome.error ?? "Unable to save the primary email account.");
    setPrimaryAccountId(outcome.value.primaryAccountId);
  }, [mailApi]);
  return { providers, accounts, primaryAccountId, loaded, savePrimaryAccount, enabled, additional, independentSmtp, error, refresh };
}
