const FALLBACK_ORIGIN = "https://albarque.invalid";
/**
 * Return an unchanged same-origin path for post-login navigation.
 * Backslashes and control characters are rejected before URL parsing because
 * browsers treat backslashes as path separators in special HTTP(S) URLs.
 */
export function internalRedirectPath(value: string | null | undefined): string | null {
  if (!value || !value.startsWith("/") || value.startsWith("//")) return null;
  if (value.includes("\\") || /[\u0000-\u0020\u007f]/.test(value)) return null;
  try {
    if (new URL(value, FALLBACK_ORIGIN).origin !== FALLBACK_ORIGIN) return null;
  } catch {
    return null;
  }
  return value;
}
