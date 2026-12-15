import { createHash } from "node:crypto";
import { createSupabaseAdmin } from "./supabase-admin";
import { claimMailAccount, releaseMailAccount, listMailAccounts, loadMailAccount, requireMailAccounts, MailAccountError } from "./mail-accounts";
import { createMailAdapter } from "./mail-adapters";
import { imapSyncSignal } from "./mail-imap-connection";
import { manualUnsubscribeWebsite, unsubscribeTargets } from "./mailing-list-headers";
import { postOneClick } from "./mailing-list-http";
import { reconcileMailingListConfirmations } from "./mailing-list-confirmations";
import { createEmailTriageRuleFromMessage, listEmailTriageRules, updateEmailTriageRule } from "./email-triage-rules";
import type { EmailTriageRuleSummary } from "@/lib/types";
import type { MailingListActivity, MailingListMetadata, MailingListRow, MailingListsResponse, UnsubscribeMethod, UnsubscribeOutcome, UnsubscribeReason } from "@/lib/mailing-lists";
type Source = {account_id: string; list_key: string; sender: string; list_id: string | null; recent_count: number; last_received_at: string; message_id: string | null; metadata: MailingListMetadata; evidence: "headers" | "likely"};
const identifier = (source: Source) => createHash("sha256").update(source.account_id + ":" + source.list_key).digest("hex");
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function senderAddress(sender:string) {
  const address=(/<([^<>]+)>\s*$/.exec(sender)?.[1] ?? sender).trim().toLowerCase();
  return /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(address)?address:undefined;
}
function senderSpamRules(rules:EmailTriageRuleSummary[],address:string) {
  return rules.filter(rule=>rule.matchType==="exact_sender" && rule.matchValue.toLowerCase()===address &&
    rule.action==="always_spam" && !rule.scopeLabelId);
}
const activeRule=(rule:EmailTriageRuleSummary)=>rule.enabled && (!rule.expiresAt || Date.parse(rule.expiresAt)>Date.now());
async function sources(userId: string, accountId?: string) {
  if (accountId && !uuid.test(accountId)) throw new MailAccountError("Invalid email account.");
  if (accountId) await loadMailAccount(userId,accountId);
  const db=createSupabaseAdmin(); const rows: Source[]=[];
  for(let offset=0;;offset+=500) {
    const {data,error}=await db.rpc("om_mailing_list_sources",{p_user_id:userId,p_account_id:accountId ?? null}).order("account_id").order("list_key").range(offset,offset+499);
    if(error) throw new Error("Unable to load mailing lists.");
    rows.push(...(data ?? [])); if(!data || data.length<500) return rows;
  }
}
async function attempts(userId:string) {
 const rows:Array<{
  id:string;account_id:string;list_key:string;status:UnsubscribeOutcome["status"] | "pending";updated_at:string;created_at:string;
  method:UnsubscribeMethod|null;failure_reason:UnsubscribeReason|null;http_status:number|null;confirmed_at:string|null;sender_confirmed_at:string|null;
 }>=[];
 for(let offset=0;;offset+=500){
  const {data,error}=await createSupabaseAdmin().from("email_mailing_list_attempts").select("id,account_id,list_key,status,updated_at,created_at,method,failure_reason,http_status,confirmed_at,sender_confirmed_at").eq("user_id",userId).order("updated_at",{ascending:false}).order("id").range(offset,offset+499);
  if(error)throw new Error("Unable to load unsubscribe status.");
  rows.push(...(data ?? []));if(!data || data.length<500)return rows;
 }
}
export async function getMailingLists(userId: string, accountId?: string): Promise<MailingListsResponse> {
  requireMailAccounts();
  const db=createSupabaseAdmin();
  const [allAccounts, rows, scansResult, attemptsResult, rules] = await Promise.all([
    listMailAccounts(userId), sources(userId,accountId),
    db.from("email_mailing_list_scans").select("account_id,status,inspected,updated_at,last_error").eq("user_id",userId),
    attempts(userId),listEmailTriageRules(userId)
  ]);
  if(scansResult.error) throw new Error("Unable to load mailing-list status.");
  await reconcileMailingListConfirmations(userId,allAccounts,rows,attemptsResult);
  const accounts=allAccounts.map(a=>({...a,scanSupported:a.transport!=="legacy_smtp"}));
  const lists: MailingListRow[]=rows.flatMap(source=>{
    const account=accounts.find(a=>a.id===source.account_id); if(!account) return [];
    const target=unsubscribeTargets(source.metadata);
    const ready=account.status==="connected" && account.enabled!==false;
    const action=ready && target.oneClick ? "one_click" : ready && target.email && account.transport!=="legacy_smtp" ? "email" : target.website ? "website" : target.email ? "manual" : "unavailable";
    const latest=attemptsResult.find(a=>a.account_id===source.account_id && a.list_key===source.list_key);
    // An interrupted external request cannot be retried safely just because a lease expired.
    const confirmed=latest?.confirmed_at || latest?.sender_confirmed_at;
    const status=confirmed ? "confirmed" : latest?.status==="pending" && Date.parse(latest.updated_at)<Date.now()-120000 ? "unknown" : latest?.status ?? "detected";
    const fallbackWebsite=status==="failed" ? manualUnsubscribeWebsite(source.sender,latest?.failure_reason==="destination" ? undefined : target.website) : undefined;
    const address=senderAddress(source.sender);
    return [{id:identifier(source), accountId:source.account_id, accountEmail:account.email,
      name:source.sender.replace(/<[^>]+>/g,"").replace(/^["']|["']$/g,"").trim() || source.list_id || source.sender,
      sender:source.sender, listId:source.list_id, evidence:source.evidence, recentCount:Number(source.recent_count),
      canBlockSender:Boolean(address),senderBlocked:Boolean(address && senderSpamRules(rules,address).some(activeRule)),
      lastReceivedAt:source.last_received_at, messageId:source.message_id, action, fallbackWebsite,
      ...(target.website && latest?.failure_reason!=="destination" ? {manualUrl:target.website} : action==="manual" ? {manualUrl:target.email?.url} : {}),status,
      ...(latest ? {attempt:{id:latest.id,method:latest.method,reason:latest.failure_reason,httpStatus:latest.http_status,canConfirm:latest.status!=="pending" && !confirmed}} : {})
    } as MailingListRow];
  });
  return {lists,scans:scansResult.data ?? [],accounts:accounts.map(({id,email,status,enabled,scanSupported})=>({id,email,status,enabled,scanSupported}))};
}
export async function setMailingListSenderBlocked(userId:string,id:string,blocked:boolean) {
  requireMailAccounts();
  if(!/^[a-f0-9]{64}$/.test(id))throw new MailAccountError("Invalid mailing list.");
  const source=(await sources(userId)).find(row=>identifier(row)===id);
  if(!source)throw new MailAccountError("Mailing list not found.",404);
  const address=senderAddress(source.sender);
  if(!address)throw new MailAccountError("This sender does not have a reliable email address.");
  const existing=senderSpamRules(await listEmailTriageRules(userId),address);
  if(!blocked) {
    for(const rule of existing.filter(activeRule))await updateEmailTriageRule(userId,rule.id,{enabled:false});
  } else if(existing.length) {
    await updateEmailTriageRule(userId,existing[0].id,{enabled:true,expiresAt:null});
  } else {
    try {
      await createEmailTriageRuleFromMessage(userId,null,{matchType:"exact_sender",matchValue:address,action:"always_spam",source:"user_explicit"});
    } catch(error) {
      // A concurrent click can win the unique rule insert. Reuse that owned rule.
      const concurrent=senderSpamRules(await listEmailTriageRules(userId),address)[0];
      if(!concurrent)throw error;
      await updateEmailTriageRule(userId,concurrent.id,{enabled:true,expiresAt:null});
    }
  }
  return {id,senderBlocked:blocked};
}
export async function getMailingListActivity(userId:string,id:string,offset=0):Promise<MailingListActivity> {
  requireMailAccounts();
  if(!/^[a-f0-9]{64}$/.test(id) || !Number.isSafeInteger(offset) || offset<0 || offset>100000)
    throw new MailAccountError("Invalid mailing-list activity request.");
  const source=(await sources(userId)).find(row=>identifier(row)===id);
  if(!source)throw new MailAccountError("Mailing list not found.",404);
  const db=createSupabaseAdmin();
  const since=new Date(Date.now()-30*86400000).toISOString();
  const base=()=>db.from("email_messages")
    .select("id,subject,sender,received_at,list_id,list_unsubscribe,mailing_list_metadata,text_body")
    .eq("user_id",userId).eq("account_id",source.account_id).eq("direction","incoming")
    .not("triage_disposition","in","(spam,trash)").gte("received_at",since);
  const escapeLike=(value:string)=>value.replace(/[\\%_]/g,"\\$&");
  // Values go through ordinary PostgREST filters, never raw `or` syntax.
  const queries=source.list_id?
    [base().ilike("mailing_list_metadata->>listId",escapeLike(source.list_id)),base().ilike("list_id",escapeLike(source.list_id))]:
    [senderAddress(source.sender)?base().ilike("sender","%"+escapeLike(senderAddress(source.sender)!)+"%"):base().eq("sender",source.sender)];
  const pages=await Promise.all(queries.map(query=>query.order("received_at",{ascending:false}).order("id").range(offset,offset+49)));
  const messages=new Map<string,MailingListActivity["messages"][number]>();
  for(const page of pages) {
    if(page.error)throw new Error("Unable to load mailing-list messages.");
    for(const message of page.data ?? []) {
      // Match discovery's canonical key, including metadata precedence. The
      // broad sender prefilter must never mix different lists or addresses.
      const metadata=message.mailing_list_metadata as MailingListMetadata|null;
      const listId=(metadata?metadata.listId:message.list_id)?.trim().toLowerCase();
      const key=listId?"id:"+listId:"sender:"+(senderAddress(message.sender) ?? message.sender.trim().toLowerCase());
      const evidence=message.list_id!=null || message.list_unsubscribe!=null || /unsubscribe|manage your preferences|配信停止|取消订阅/i.test(message.text_body ?? "");
      if(key!==source.list_key || !evidence)continue;
      messages.set(message.id,{id:message.id,subject:message.subject,sender:message.sender,receivedAt:message.received_at});
    }
  }
  return {messages:[...messages.values()].sort((a,b)=>Date.parse(b.receivedAt)-Date.parse(a.receivedAt)||a.id.localeCompare(b.id)),
    ...(pages.some(page=>(page.data?.length ?? 0)===50)?{nextOffset:offset+50}:{})};
}
export async function requestMailingListUnsubscribe(userId: string, id: string) {
  requireMailAccounts();
  if(!/^[a-f0-9]{64}$/.test(id)) throw new MailAccountError("Invalid mailing list.");
  const source=(await sources(userId)).find(s=>identifier(s)===id);
  if(!source) throw new MailAccountError("Mailing list not found.",404);
  const {account,leaseId}=await claimMailAccount(userId,source.account_id);
  const db=createSupabaseAdmin(); let adapter: Awaited<ReturnType<typeof createMailAdapter>> | undefined;
  let attemptId: string | undefined;
  try {
    requireMailAccounts(account.provider);
    const target=unsubscribeTargets(source.metadata);
    if(!target.oneClick && (!target.email || account.transport==="legacy_smtp")) throw new MailAccountError("Use the sender's unsubscribe page.",409);
    const method:UnsubscribeMethod=target.oneClick ? "one_click" : "email";
    const {data,error}=await db.from("email_mailing_list_attempts").insert({user_id:userId,account_id:account.id,list_key:source.list_key,status:"pending",method}).select("id").single();
    if(error?.code==="23505") throw new MailAccountError("An unsubscribe request already exists. Check its result before continuing.",409);
    if(error || !data) throw new Error("Unable to record unsubscribe request.");
    attemptId=data.id;
    let outcome:UnsubscribeOutcome={status:"failed",reason:target.oneClick ? "connection" : "account"};
    try {
      if(target.oneClick) outcome=await postOneClick(target.oneClick);
      else {
        adapter=await createMailAdapter(account);
        // From is supplied by the account adapter; the browser cannot override it.
        outcome={status:"unknown",reason:"provider"};
        const result=await adapter.send({to:[target.email!.to],cc:[],bcc:[],subject:target.email!.subject,text:target.email!.text,references:[],attachments:[]});
        if(result.accepted) outcome={status:"request_sent"};
      }
    } catch { /* Preserve unknown after a send may have reached the provider. */ }
    const {error:saveError}=await db.from("email_mailing_list_attempts").update({status:outcome.status,failure_reason:outcome.reason ?? null,http_status:outcome.httpStatus ?? null,updated_at:new Date().toISOString()}).eq("id",attemptId).eq("user_id",userId);
    if(saveError) throw new Error("Request outcome could not be saved. Do not submit it again.");
    return {id,...outcome,method};
  } finally { await adapter?.close(); await releaseMailAccount(account,leaseId); }
}
export async function confirmMailingListUnsubscribe(userId:string, id:string, attemptId:string) {
  requireMailAccounts();
  if(!uuid.test(attemptId)) throw new MailAccountError("Invalid unsubscribe attempt.");
  const source=(await sources(userId)).find(s=>identifier(s)===id);
  if(!source) throw new MailAccountError("Mailing list not found.",404);
  const {data,error}=await createSupabaseAdmin().from("email_mailing_list_attempts")
    .update({sender_confirmed_at:new Date().toISOString(),updated_at:new Date().toISOString()})
    .eq("id",attemptId).eq("user_id",userId).eq("account_id",source.account_id).eq("list_key",source.list_key)
    .in("status",["request_sent","unknown","failed"]).is("confirmed_at",null).is("sender_confirmed_at",null).select("id").maybeSingle();
  if(error?.code==="23505") throw new MailAccountError("A newer unsubscribe attempt already exists. Refresh to check its status.",409);
  if(error) throw new Error("Unable to record sender confirmation.");
  if(!data) throw new MailAccountError("Unsubscribe attempt not found.",404);
  return {id,status:"confirmed"};
}
export async function startMailingListScan(userId:string,accountId:string) {
  requireMailAccounts();
  const account=await loadMailAccount(userId,accountId);
  requireMailAccounts(account.provider);
  if(account.status!=="connected" || account.enabled===false) throw new MailAccountError("Reconnect or enable this email account before scanning.",409);
  if(account.transport==="legacy_smtp") throw new MailAccountError("Older-mail scanning is unavailable for this account.",409);
  const db=createSupabaseAdmin();
  // Never reset a running scan or lose its persisted checkpoint.
  const {error}=await db.from("email_mailing_list_scans").upsert({user_id:userId,account_id:accountId},{onConflict:"account_id",ignoreDuplicates:true});
  if(error) throw new Error("Unable to queue mailing-list scan.");
  const {error:retryError}=await db.from("email_mailing_list_scans").update({status:"queued",last_error:null,updated_at:new Date().toISOString()}).eq("user_id",userId).eq("account_id",accountId).in("status",["failed"]);
  if(retryError) throw new Error("Unable to resume mailing-list scan.");
  const {error:restartError}=await db.from("email_mailing_list_scans").update({status:"queued",cursor:{},inspected:0,last_error:null,updated_at:new Date().toISOString()}).eq("user_id",userId).eq("account_id",accountId).eq("status","complete");
  if(restartError) throw new Error("Unable to restart mailing-list scan.");
  return {queued:true};
}
export async function processMailingListScan(userId:string,accountId:string) {
  const db=createSupabaseAdmin();
  const {account,leaseId}=await claimMailAccount(userId,accountId).catch(async(error:unknown)=>{
    await db.from("email_mailing_list_scans").update({status:"failed",last_error:"retry",updated_at:new Date().toISOString()}).eq("user_id",userId).eq("account_id",accountId);
    throw error;
  }); let adapter: Awaited<ReturnType<typeof createMailAdapter>>|undefined;
  const imapSignal=imapSyncSignal(account.transport);
  let failure:unknown;
  try {
    requireMailAccounts(account.provider);
    const {data:scan,error}=await db.from("email_mailing_list_scans").select("*").eq("user_id",userId).eq("account_id",accountId).in("status",["queued","running"]).maybeSingle();
    if(error) throw new Error("Unable to load scan checkpoint.");
    if(!scan) return {inspected:0};
    adapter=await createMailAdapter(account,account.email,imapSignal);
    if(!adapter.mailingListBatch) throw new MailAccountError("Older-mail scanning is unavailable for this account.",409);
    const batch=await adapter.mailingListBatch(scan.cursor);
    imapSignal?.throwIfAborted();
    const records=batch.items.filter(item=>item.metadata.listId || item.metadata.unsubscribe).map(item=>({
      user_id:userId,account_id:accountId,
      fingerprint:createHash("sha256").update(item.messageHeaderId || item.id).digest("hex"),
      sender:item.sender,message_header_id:item.messageHeaderId ?? null,received_at:item.receivedAt,metadata:item.metadata
    }));
    // Commit under the current account lease in the same transaction as the checkpoint.
    const {error:commitError}=await db.rpc("om_commit_mailing_list_scan",{
      p_user_id:userId,p_account_id:accountId,p_lease_id:leaseId,p_generation:account.generation,
      p_cursor:batch.cursor,p_records:records,p_inspected:batch.items.length,p_complete:batch.complete
    });
    if(commitError) throw new Error("Mailing-list scan checkpoint rejected.");
    return {inspected:batch.items.length};
  } catch(error) {
    failure=imapSignal?.aborted ? imapSignal.reason : error;
    await db.from("email_mailing_list_scans").update({status:"failed",last_error:failure instanceof MailAccountError && failure.status===401 ? "reconnect" : "retry",updated_at:new Date().toISOString()}).eq("user_id",userId).eq("account_id",accountId);
    throw failure;
  } finally { await adapter?.close(); await releaseMailAccount(account,leaseId,failure); }
}
