import { smtpSenderCheckSubject } from "@/lib/smtp-sender-check";
import { smtpSenderCheckText } from "./smtp-sender-check-triage";
import { smtpSenderReadiness } from "@/lib/smtp-sender-options";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Socket } from "node:net";
import { createSupabaseAdmin } from "./supabase-admin";
import { encryptSecret, decryptSecret } from "./secret-crypto";
import { MailAccountError } from "./mail-accounts";
import { smtpClient, type MailSend } from "./mail-adapters";
import { checkFixedWindowRateLimit } from "./rate-limit";
import { createResendClient } from "./resend-inbound";
import { getResendFromEmail } from "./email-config";
const profileFields = "id,name,hostname,port,verified_at,enabled,revision";
const identityFields = "id,email,display_name,profile_id,account_id,reply_to,signature,preferred,enabled,ownership_verified_at,accepted_revision";
const db = () => createSupabaseAdmin({typed:true});
const bad = (message: string) => new MailAccountError(message, 409);
function requiredText(value: unknown, max: number) {
  if (typeof value !== "string" || !value.trim() || value.length > max || /[\x00-\x1f\x7f]/.test(value)) throw bad("Invalid SMTP setting.");
  return value.trim();
}
function address(value: unknown) {
  const email = requiredText(value, 254).toLowerCase();
  if (!/^[a-z0-9.!#$%&'*+/=?^_\x60{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(email)) throw bad("Enter one email address.");
  return email;
}
async function limit(user: string, scope: string, maximum: number) {
  if (!(await checkFixedWindowRateLimit({scope, key:user, limit:maximum, windowSeconds:3600})).allowed) throw new MailAccountError("Too many attempts. Try again later.",429);
}
export async function smtpSettings(user: string) {
  const [profiles, identities] = await Promise.all([
    db().from("email_smtp_profiles").select(profileFields).eq("user_id",user).order("name"),
    db().from("email_sending_identities").select(identityFields).eq("user_id",user).order("email")
  ]);
  if (profiles.error || identities.error) throw bad("Unable to load outgoing settings.");
  return {profiles: profiles.data, identities: identities.data};
}
async function loadProfile(user: string, id: string) {
  const {data,error} = await db().from("email_smtp_profiles").select("*").eq("user_id",user).eq("id",id).single();
  if (error || !data) throw bad("Outgoing server unavailable.");
  return data;
}
async function loadIdentity(user: string, id: string) {
  const {data,error} = await db().from("email_sending_identities").select("*").eq("user_id",user).eq("id",id).single();
  if (error || !data) throw bad("Sender identity unavailable.");
  return data;
}
async function connect(profile: Awaited<ReturnType<typeof loadProfile>>, socket?: Socket) {
  const {username,password} = JSON.parse(decryptSecret(profile.encrypted_credentials));
  // Verification, sender checks and submission all use the bounded SMTP transport.
  return smtpClient({smtpHost:profile.hostname,smtpPort:profile.port,username,password}, socket);
}
async function saveProfile(user: string, id: string, input: Record<string,unknown>) {
  const old = id ? await loadProfile(user,id) : null;
  const port = Number(input.port);
  if (port !== 465 && port !== 587) throw bad("Choose TLS 465 or STARTTLS 587.");
  const hostname = requiredText(input.hostname,253).toLowerCase();
  const name = requiredText(input.name,120);
  if (!/^[a-z0-9.-]+$/.test(hostname)) throw bad("Invalid SMTP hostname.");
  const password = input.password;
  if (typeof password !== "string" || !password.length || password.length > 4096) throw bad("Enter credentials for this server.");
  const encrypted_credentials = encryptSecret(JSON.stringify({username:requiredText(input.username,320),password}));
  const profile = {name,hostname,port,encrypted_credentials,revision:randomUUID(),enabled:input.enabled !== false,verified_at:null};
  const result = old ? await db().from("email_smtp_profiles").update(profile).eq("user_id",user).eq("id",id).eq("revision",old.revision).select("id").single()
    : await db().from("email_smtp_profiles").insert({...profile,user_id:user}).select("id").single();
  if (result.error) throw bad("Server settings could not be saved.");
  return result.data;
}
async function verifyProfile(user: string, id: string) {
  await limit(user,"smtp-connect",12);
  const profile = await loadProfile(user,id);
  let client;
  try { client = await connect(profile); await client.verify(); }
  catch {
    await db().from("email_smtp_profiles").update({verified_at:null}).eq("user_id",user).eq("id",id).eq("revision",profile.revision);
    throw bad("SMTP connection or authentication failed.");
  }
  finally { client?.close(); }
  if ((await db().from("email_smtp_profiles").update({verified_at:new Date().toISOString()}).eq("user_id",user).eq("id",id).eq("revision",profile.revision).select("id").single()).error) throw bad("Server changed. Verify it again.");
  return;
}
async function saveIdentity(user: string, id: string, input: Record<string,unknown>) {
  const previous = input.action === "editIdentity" ? await loadIdentity(user,id) : null;
  if (typeof input.signature === "string" && input.signature.trim().length > 80) throw bad("Use a signature of up to 80 characters.");
  const record = {display_name:requiredText(input.displayName,200),profile_id:requiredText(input.profileId,36),
    reply_to:input.replyTo ? address(input.replyTo) : null,signature:typeof input.signature === "string" ? input.signature.trim() : null,preferred:input.preferred === true};
  const table = db().from("email_sending_identities");
  const result = previous ? await table.update({...record,...(previous.profile_id !== record.profile_id ? {accepted_revision:null,enabled:false} : {})})
    .eq("user_id",user).eq("id",id).eq("profile_id",previous.profile_id).select("id").single()
    : await table.insert({...record,email:address(input.email),account_id:input.accountId ? requiredText(input.accountId,36) : null,user_id:user}).select("id").single();
  if (result.error) throw bad("Identity already exists or the selected mailbox or server is unavailable.");
  return result.data;
}
async function issueChallenge(user: string, identity: Awaited<ReturnType<typeof loadIdentity>>) {
  await limit(user,"smtp-ownership-challenge",6);
  await limit(identity.email,"smtp-ownership-recipient",4);
  const code = randomBytes(20).toString("hex");
  const result = await db().from("email_sending_identities").update({challenge_digest:digest(code),challenge_expires_at:new Date(Date.now()+900000).toISOString(),challenge_issued_at:new Date().toISOString()}).eq("user_id",user).eq("id",identity.id);
  if (result.error) throw bad("Unable to issue confirmation.");
  // A user-controlled relay can read any challenge it transports. Use the trusted service sender.
  const delivery = await createResendClient().emails.send({from:getResendFromEmail(),to:identity.email,subject:"Confirm your Albarque sending identity",text:"Your confirmation code is "+code+". It expires in 15 minutes."});
  if (delivery.error) throw bad("Confirmation email could not be submitted.");
  return;
}
async function confirmOwnership(user: string, id: string, code: unknown) {
  await limit(user,"smtp-ownership-confirm",20);
  const now = new Date().toISOString();
  const result = await db().from("email_sending_identities").update({ownership_verified_at:now,challenge_digest:null,challenge_expires_at:null}).eq("user_id",user).eq("id",id).eq("challenge_digest",digest(requiredText(code,64))).gt("challenge_expires_at",now).select("id").single();
  if (result.error) throw bad("Invalid or expired confirmation code.");
  return;
}
async function verifyProvider(user: string, identity: Awaited<ReturnType<typeof loadIdentity>>) {
  await limit(user,"smtp-provider-verification",8);
  const profile = await loadProfile(user,identity.profile_id);
  if (!identity.ownership_verified_at || !profile.enabled || !profile.verified_at) throw bad("Confirm identity ownership and verify the outgoing server first.");
  let client;
  try {
    client = await connect(profile);
    const submitted = await client.sendMail({from:{name:identity.display_name,address:identity.email},to:identity.email,subject:smtpSenderCheckSubject,text:smtpSenderCheckText(user,identity.email)});
    if (!submitted.accepted.length) throw bad("Sender check rejected.");
  } catch { throw bad("Outgoing server did not confirm acceptance."); }
  finally { client?.close(); }
  if ((await db().from("email_sending_identities").update({accepted_revision:profile.revision,enabled:true}).eq("user_id",user).eq("id",identity.id).eq("profile_id",profile.id).select("id").single()).error) throw bad("Identity changed. Verify again.");
  return;
}
export async function configureSmtp(user: string, input: Record<string,unknown>) {
  const id = input.id ? requiredText(input.id,36) : "";
  await limit(user,"smtp-settings",90);
  if (input.action === "saveProfile") return saveProfile(user,id,input);
  if (input.action === "deleteProfile" || input.action === "toggleProfile") {
    const table = db().from("email_smtp_profiles");
    const query = input.action === "deleteProfile" ? table.delete() : table.update({enabled:input.enabled === true});
    if ((await query.eq("user_id",user).eq("id",id).select("id").single()).error) throw bad("Server is missing or still in use.");
    return;
  }
  if (input.action === "verifyProfile") return verifyProfile(user,id);
  if (input.action === "deleteIdentity") {
    const result = await db().from("email_sending_identities").delete().eq("user_id",user).eq("id",id).select("id").single();
    if (result.error) throw bad("This identity is missing or has saved mail. Disable it to preserve its history.");
    return;
  }
  if (input.action === "createIdentity" || input.action === "editIdentity") return saveIdentity(user,id,input);
  const identity = await loadIdentity(user,id);
  if (input.action === "challenge") return issueChallenge(user,identity);
  if (input.action === "confirm") return confirmOwnership(user,id,input.code);
  if (input.action === "verifySender") return verifyProvider(user,identity);
  if (input.action === "preferences") {
    const updates = {preferred:input.preferred === true,enabled:input.enabled === true};
    if (updates.enabled && !identity.ownership_verified_at) throw bad("Verify identity ownership first.");
    if ((await db().from("email_sending_identities").update(updates).eq("user_id",user).eq("id",id)).error) throw bad("Unable to save preferences.");
    return;
  }
  throw bad("Unknown settings action.");
}
function digest(code:string) { return createHash("sha256").update(code).digest("hex"); }
export async function authorizedSmtpSender(user:string,id:string,accountId:string|null,email:string,revision?:string) {
  if (process.env.ALBARQUE_INDEPENDENT_SMTP !== "true" || process.env.ALBARQUE_MULTI_ACCOUNT_EMAIL !== "true") throw bad("Independent SMTP is disabled.");
  const identity = await loadIdentity(user,id);
  const profile = await loadProfile(user,identity.profile_id);
  if (identity.account_id !== accountId || identity.email !== email.toLowerCase() || smtpSenderReadiness(identity, profile).status !== "ready" || (revision !== undefined && revision !== profile.revision)) throw bad("This SMTP identity is unavailable. Review the outgoing server and identity.");
  return {identity,profile};
}
const SMTP_SUBMISSION_DEADLINE_MS = 60_000;
export class SmtpSubmissionRejected extends Error {}
export async function submitIndependentMail(binding:Awaited<ReturnType<typeof authorizedSmtpSender>>, message:MailSend) {
  const {identity,profile} = binding;
  // The non-pooled transport's close() does not close an in-flight SMTP connection.
  const socket = new Socket();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      socket.destroy();
      reject(new Error("SMTP submission deadline exceeded."));
    }, SMTP_SUBMISSION_DEADLINE_MS);
  });
  const submit = async () => {
    const client = await connect(profile, socket);
    try {
      if (socket.destroyed) throw new Error("SMTP submission deadline exceeded.");
      return await client.sendMail({...message,from:{name:identity.display_name,address:identity.email},replyTo:identity.reply_to || undefined,
        priority:message.highPriority ? "high" : undefined,attachments:message.attachments.map(a=>({...a,cid:a.contentId}))});
    } finally {
      client.close();
    }
  };
  try {
    const result = await Promise.race([deadline, submit()]);
    if (result.rejected?.length && result.accepted.length) throw bad("Partial SMTP submission.");
    if (!result.accepted.length) throw new SmtpSubmissionRejected("The SMTP server did not accept the recipients.");
    return {id:result.messageId,accepted:true};
  } catch (error) {
    const failure = error as {code?:string;responseCode?:number};
    if (error instanceof SmtpSubmissionRejected) throw error;
    if (failure.code === "EAUTH") throw new SmtpSubmissionRejected("SMTP authentication failed. Replace the outgoing server credentials before retrying.");
    if (failure.responseCode && failure.responseCode >= 500) throw new SmtpSubmissionRejected("The SMTP server rejected this submission. Review the sender and recipients.");
    throw bad("SMTP submission could not be confirmed. Check the server before trying again.");
  } finally {
    clearTimeout(timer);
  }
}
