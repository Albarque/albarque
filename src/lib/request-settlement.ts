export const confirmedRequestReasonPrefix = "Closed automatically: a later email from the same sender";
export function readConfirmedRequestReason(reason: string | null | undefined) {
  if (!reason?.startsWith(confirmedRequestReasonPrefix)) return undefined;
  const metadata = reason.match(/\n\[confirmation:([\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}):([^\]]+)\]$/i);
  if (!metadata || !Number.isFinite(Date.parse(metadata[2]))) return undefined;
  return { reason: reason.slice(0, metadata.index), confirmationId: metadata[1], completedAt: metadata[2] };
}
