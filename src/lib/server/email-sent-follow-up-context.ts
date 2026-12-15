import { loadMailAccount, mailAccessToken } from "./mail-accounts";
import type { SupabaseLike } from "./email-triage-types";
/** Read exact metadata for a confirmed outgoing projection; never infer a thread from subjects. */
export async function hydrateSentFollowUpContext(userId:string,sourceId:string,draftId:string,accountId:string,nativeId:string,db:SupabaseLike):Promise<boolean>{
 try{
  const source=await db.from("email_messages").select("direction,provider,message_id,gmail_thread_id,outgoing_draft_id").eq("user_id",userId).eq("id",sourceId).eq("account_id",accountId).maybeSingle();
  if(source.error||!source.data||source.data.direction!=="outgoing"||source.data.outgoing_draft_id!==draftId)return false;
  if(source.data.gmail_thread_id||/^<[^<>\s]+@[^<>\s]+>$/.test(source.data.message_id??""))return true;
  const provider=source.data.provider;if(!["gmail","outlook"].includes(provider)||!nativeId)return false;
  const account=await loadMailAccount(userId,accountId);if(account.provider!==provider)return false;
  const token=await mailAccessToken(account);
  const url=provider==="gmail"?`https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(nativeId)}?format=metadata&metadataHeaders=Message-ID`:`https://graph.microsoft.com/v1.0/me/messages/${encodeURIComponent(nativeId)}?$select=conversationId,internetMessageId`;
  const response=await fetch(url,{headers:{authorization:`Bearer ${token}`,Prefer:'IdType="ImmutableId"'},redirect:"error",signal:AbortSignal.timeout(15000)});
  if(!response.ok)return false;
  const data=await response.json() as {threadId?:unknown;conversationId?:unknown;internetMessageId?:unknown;payload?:{headers?:Array<{name?:string;value?:string}>}};
  const thread=provider==="gmail"?data.threadId:data.conversationId;
  const header=provider==="gmail"?data.payload?.headers?.find(h=>h.name?.toLowerCase()==="message-id")?.value:data.internetMessageId;
  const patch:Record<string,string>={};
  if(typeof thread==="string"&&thread.trim()&&thread.length<=512)patch.gmail_thread_id=thread;
  if(typeof header==="string"&&header.length<=998&&/^<[^<>\s]+@[^<>\s]+>$/.test(header.trim()))patch.message_id=header.trim();
  if(!Object.keys(patch).length)return false;
  const updated=await db.from("email_messages").update(patch).eq("user_id",userId).eq("id",sourceId).eq("account_id",accountId).eq("direction","outgoing").eq("outgoing_draft_id",draftId).is("gmail_thread_id",null);
  if(updated.error)return false;
  const reconciled=await db.rpc!("om_reconcile_email_follow_up",{p_user_id:userId,p_message_id:sourceId});
  return !reconciled?.error;
 }catch{return false;} // The saved plan remains usable manually when provider metadata is unavailable.
}
