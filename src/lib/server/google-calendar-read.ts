/** Bounded provider pagination; never return a silently incomplete calendar. */
export async function readGoogleCalendarPages<T>(initial: URL, headers: HeadersInit, signal?: AbortSignal): Promise<T[]> {
  const items: T[] = [], seen = new Set<string>(); let next: string | undefined;
  for (let page = 0; page < 40; page++) {
    const url = new URL(initial);
    if (next) url.searchParams.set("pageToken", next);
    const timeout = AbortSignal.timeout(15000);
    const response = await fetch(url, { headers, redirect: "error", signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    if (!response.ok) throw new Error(`Could not load Google Calendar events (HTTP ${response.status}).`);
    const data = await response.json() as { items?: T[]; nextPageToken?: string };
    items.push(...(data.items ?? []));
    if (items.length > 10000) throw new Error("Calendar results exceed this range. Narrow the dates.");
    next = data.nextPageToken;
    if (!next) return items;
    if (seen.has(next)) throw new Error("Google Calendar pagination did not advance.");
    seen.add(next);
  }
  throw new Error("Calendar results exceed this range. Narrow the dates.");
}
