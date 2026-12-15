import type { DiscoveryReminder } from "@/lib/discovery";
import type { TodayState } from "./today-state";
const minute = 60000;
const delays = [15, 60, 180] as const;
const limit = 12;
const validToken = (value: unknown) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
export type SuggestionReminder = DiscoveryReminder & { at: number };
function active(state: TodayState | undefined, now: number) {
  const entries = state?.suggestionReminders;
  if (!Array.isArray(entries)) return [];
  const reminders: SuggestionReminder[] = [];
  for (const item of entries.slice(0, limit)) {
    if (!item || !validToken(item.token) || !Number.isSafeInteger(item.at) || !Number.isSafeInteger(item.until) ||
        item.until <= now || item.until > now + 24 * 60 * minute || item.at >= item.until ||
        item.at > now + 180 * minute || item.at < now - 24 * 60 * minute) continue;
    reminders.push({ token: item.token, at: item.at, until: item.until });
  }
  return reminders;
}
// A reminder belongs to one expiring background offer. It never keeps the
// proposal, a review ticket or evidence alive. No adaptive ranking opt-in needed.
export function discoveryReminders(state: TodayState | undefined,
  change: (update: (current: TodayState) => TodayState) => void, clock = Date.now) {
  const now = clock();
  const entries = active(state, now);
  function options(offer: DiscoveryReminder | undefined, at = now) {
    if (!offer || !validToken(offer.token) || !Number.isSafeInteger(offer.until) ||
        offer.until > at + 24 * 60 * minute) return [];
    return delays.filter(minutes => at + (minutes + 1) * minute < offer.until);
  }
  function get(token?: string) { return entries.find(item => item.token === token); }
  return {
    options, get,
    waiting(token?: string, asOf = now) {
      // A suspended browser may rerender after expiry before its next poll.
      // Keep offers hidden that were still waiting at the last status check.
      const entry = get(token) ?? (token && asOf < now
        ? active(state, asOf).find(item => item.token === token) : undefined);
      return entry && entry.at > asOf ? entry : undefined;
    },
    set(offer: DiscoveryReminder, minutes: typeof delays[number]) {
      const at = clock();
      if (!options(offer, at).includes(minutes)) return false;
      const entry = { token: offer.token, until: offer.until, at: at + minutes * minute };
      change(current => ({ ...current, suggestionReminders: [
        entry, ...active(current, at).filter(item => item.token !== offer.token),
      ].slice(0, limit) }));
      return true;
    },
    cancel(token: string) {
      change(current => ({ ...current, suggestionReminders: active(current, clock()).filter(item => item.token !== token) }));
    },
  };
}
