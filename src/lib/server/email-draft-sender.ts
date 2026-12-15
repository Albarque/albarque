import { EmailServiceConflictError } from "./email-service-types";
import { authorizedSmtpSender } from "./independent-smtp";
type SavedSender = {
  smtp_identity_id?: string | null;
  smtp_profile_revision?: string | null;
};
export async function bindSmtpDraftSender(
  userId: string, identityId: string | undefined, accountId: string | null, fromEmail: string, revision?: string,
) {
  if (!identityId) return null;
  const { identity, profile } = await authorizedSmtpSender(userId, identityId, accountId, fromEmail, revision);
  return {
    fromEmail: identity.email,
    signature: { closingPhrase: "", signatureName: identity.signature ?? "" },
    columns: { smtp_identity_id: identity.id, smtp_profile_revision: profile.revision },
  };
}
export function assertSameSmtpDraftSender(saved: SavedSender, sender: Awaited<ReturnType<typeof bindSmtpDraftSender>>) {
  if ((saved.smtp_identity_id ?? null) !== (sender?.columns.smtp_identity_id ?? null) ||
      (saved.smtp_profile_revision ?? null) !== (sender?.columns.smtp_profile_revision ?? null)) {
    throw new EmailServiceConflictError("The existing draft is bound to another transport. Review it before creating a new draft.");
  }
}
