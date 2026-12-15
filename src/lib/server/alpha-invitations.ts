import { createHash, randomUUID } from "node:crypto";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { isValidEmailAddress, normalizeEmailAddress } from "@/lib/auth";
import { createConfirmedAlphaUser, createSupabaseAdmin, deleteConfirmedAlphaUser } from "./supabase-admin";
export const PUBLIC_INVITE_REDEMPTION_ERROR =
  "This invitation link cannot be redeemed. Check the email address or request a new invite.";
export type AlphaInviteClaim = {
  id: string;
  email: string;
};
export type RedeemAlphaInviteInput = {
  email?: string;
  password?: string;
  inviteToken?: string;
};
type CreateUser = (email: string, password: string, supabase: SupabaseClient) => Promise<Pick<User, "id">>;
type DeleteUser = (userId: string, supabase: SupabaseClient) => Promise<void>;
export class AlphaInviteRedemptionError extends Error {
  readonly status: number;

  constructor(status = 400) {
    super(PUBLIC_INVITE_REDEMPTION_ERROR);
    this.name = "AlphaInviteRedemptionError";
    this.status = status;
  }
}
export function hashInviteToken(token: string) {
  return createHash("sha256").update(token, "utf8").digest("hex");
}
function isInviteTokenShape(token: string) {
  return /^[A-Za-z0-9_-]{32,256}$/.test(token);
}
export function validateRedeemAlphaInviteInput(input: RedeemAlphaInviteInput) {
  const email = normalizeEmailAddress(input.email);
  const password = input.password ?? "";
  const inviteToken = input.inviteToken?.trim() ?? "";

  if (!email || !isValidEmailAddress(email) || password.length < 8 || !isInviteTokenShape(inviteToken)) {
    throw new AlphaInviteRedemptionError(400);
  }

  return { email, password, inviteToken };
}
export async function redeemAlphaInvite({
  input,
  supabase = createSupabaseAdmin(),
  requestId = randomUUID(),
  now = new Date(),
  createUser = createConfirmedAlphaUser,
  deleteUser = deleteConfirmedAlphaUser
}: {
  input: RedeemAlphaInviteInput;
  supabase?: SupabaseClient;
  requestId?: string;
  now?: Date;
  createUser?: CreateUser;
  deleteUser?: DeleteUser;
}) {
  const { email, password, inviteToken } = validateRedeemAlphaInviteInput(input);
  const tokenHash = hashInviteToken(inviteToken);
  const claim = await claimAlphaInvite({
    supabase,
    tokenHash,
    email,
    requestId,
    now
  });

  let user: Pick<User, "id"> | null = null;

  try {
    user = await createUser(email, password, supabase);
  } catch (error) {
    await releaseClaimAfterFailure(supabase, claim.id, requestId, error);
    throw new AlphaInviteRedemptionError(400);
  }

  try {
    const finalized = await finalizeAlphaInvite({
      supabase,
      inviteId: claim.id,
      requestId,
      userId: user.id,
      now
    });

    if (!finalized) {
      throw new Error("Invite finalize RPC returned false.");
    }
  } catch (error) {
    await compensateCreatedUser(deleteUser, user.id, supabase);
    await releaseClaimAfterFailure(supabase, claim.id, requestId, error);
    throw new AlphaInviteRedemptionError(500);
  }

  return {
    ok: true,
    userId: user.id,
    email
  };
}
async function claimAlphaInvite({
  supabase,
  tokenHash,
  email,
  requestId,
  now
}: {
  supabase: Pick<SupabaseClient, "rpc">;
  tokenHash: string;
  email: string;
  requestId: string;
  now: Date;
}): Promise<AlphaInviteClaim> {
  const { data, error } = await supabase.rpc("om_claim_alpha_invite", {
    p_token_hash: tokenHash,
    p_email: email,
    p_request_id: requestId,
    p_now: now.toISOString()
  });

  if (error) {
    console.warn("[alpha-invite] claim failed:", error.message);
    throw new AlphaInviteRedemptionError(500);
  }

  const row = readSingleRpcRow<AlphaInviteClaim>(data);
  if (!row) {
    throw new AlphaInviteRedemptionError(400);
  }

  return row;
}
async function finalizeAlphaInvite({
  supabase,
  inviteId,
  requestId,
  userId,
  now
}: {
  supabase: Pick<SupabaseClient, "rpc">;
  inviteId: string;
  requestId: string;
  userId: string;
  now: Date;
}) {
  const { data, error } = await supabase.rpc("om_finalize_alpha_invite", {
    p_invite_id: inviteId,
    p_request_id: requestId,
    p_user_id: userId,
    p_now: now.toISOString()
  });

  if (error) {
    throw new Error(error.message);
  }

  return data === true;
}
async function releaseAlphaInviteClaim({
  supabase,
  inviteId,
  requestId,
  lastError,
  now
}: {
  supabase: Pick<SupabaseClient, "rpc">;
  inviteId: string;
  requestId: string;
  lastError: string;
  now: Date;
}) {
  const { error } = await supabase.rpc("om_release_alpha_invite_claim", {
    p_invite_id: inviteId,
    p_request_id: requestId,
    p_last_error: lastError.slice(0, 500),
    p_now: now.toISOString()
  });

  if (error) {
    throw new Error(error.message);
  }
}
async function releaseClaimAfterFailure(
  supabase: Pick<SupabaseClient, "rpc">,
  inviteId: string,
  requestId: string,
  error: unknown
) {
  try {
    await releaseAlphaInviteClaim({
      supabase,
      inviteId,
      requestId,
      lastError: error instanceof Error ? error.message : String(error),
      now: new Date()
    });
  } catch (releaseError) {
    console.error(
      "[alpha-invite] failed to release invite claim:",
      releaseError instanceof Error ? releaseError.message : releaseError
    );
  }
}
async function compensateCreatedUser(deleteUser: DeleteUser, userId: string, supabase: SupabaseClient) {
  try {
    await deleteUser(userId, supabase);
  } catch (deleteError) {
    console.error(
      "[alpha-invite] failed to delete user after invite finalize failure:",
      deleteError instanceof Error ? deleteError.message : deleteError
    );
  }
}
function readSingleRpcRow<T>(data: unknown): T | null {
  if (Array.isArray(data)) {
    return (data[0] as T | undefined) ?? null;
  }

  return (data as T | null) ?? null;
}
