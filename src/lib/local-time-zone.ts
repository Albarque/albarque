/**
 * The time zone of this computer. The hosted service fixed several dates to
 * Tokyo time; the desktop app runs its server on the person's own computer, so
 * its zone is theirs. Falls back to UTC where the runtime cannot say.
 */
export function localTimeZone(): string {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return zone && zone !== "Etc/Unknown" ? zone : "UTC";
  } catch {
    return "UTC";
  }
}
