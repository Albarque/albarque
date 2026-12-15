import { NextResponse } from "next/server";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { mailAccountError, MailAccountError } from "@/lib/server/mail-accounts";
import { getMailingLists, startMailingListScan, requestMailingListUnsubscribe, confirmMailingListUnsubscribe, setMailingListSenderBlocked } from "@/lib/server/mailing-lists";
export const runtime="nodejs";
export const maxDuration=300;
export const GET=withRouteAuth(async(user,request)=>NextResponse.json(await getMailingLists(user.id,new URL(request.url).searchParams.get("accountId") || undefined)),{mappers:[mailAccountError],fallback:{message:"Unable to load mailing lists."}});
export const POST=withRouteAuth(async(user,request)=>{
  if(request.headers.get("origin") && request.headers.get("origin")!==new URL(request.url).origin) throw new MailAccountError("Invalid request origin.",403);
  const body=await request.json().catch(()=>null);
  if(body?.operation==="block_sender" && typeof body.id==="string" && typeof body.blocked==="boolean")
    return NextResponse.json(await setMailingListSenderBlocked(user.id,body.id,body.blocked));
  if(body?.operation==="scan" && typeof body.accountId==="string")
    return NextResponse.json(await startMailingListScan(user.id,body.accountId));
  if(body?.operation==="confirm" && body.senderConfirmed===true && typeof body.id==="string" &&
    /^[a-f0-9]{64}$/.test(body.id) && typeof body.attemptId==="string")
    return NextResponse.json(await confirmMailingListUnsubscribe(user.id,body.id,body.attemptId));
  if(body?.operation==="unsubscribe" && Array.isArray(body.ids) && body.ids.length>0 && body.ids.length<=10 && body.ids.every((id:unknown)=>typeof id==="string" && /^[a-f0-9]{64}$/.test(id)) && new Set(body.ids).size===body.ids.length) {
    const results=[];
    for(const id of body.ids) {
      try {results.push(await requestMailingListUnsubscribe(user.id,id));}
      catch(error) {results.push({id,status:"failed",error:error instanceof MailAccountError ? error.message : "Unable to submit request. Refresh to check its status."});}
    }
    return NextResponse.json({results});
  }
  throw new MailAccountError("Invalid mailing-list action.");
},{mappers:[mailAccountError],fallback:{status:400,message:"Unable to complete mailing-list action."}});
