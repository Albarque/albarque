import { redirect } from "next/navigation";
type InviteSearchParams = Record<string, string | string[] | undefined> | undefined;
/**
 * Alpha invite links land on / or /login with ?invite=<token>[&email=...].
 * Both routes forward them to /today, where the auth gate redeems the invite.
 * No-op when there is no invite param; otherwise throws NEXT_REDIRECT.
 */
export function redirectWithInvite(params: InviteSearchParams): void {
  const invite = firstSearchParam(params?.invite)?.trim();
  if (!invite) return;

  const next = new URLSearchParams({ invite });
  const email = firstSearchParam(params?.email)?.trim();
  if (email) next.set("email", email);
  redirect(("/today?" + next.toString()) as never);
}
function firstSearchParam(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}
