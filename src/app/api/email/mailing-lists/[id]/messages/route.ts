import { NextResponse } from "next/server";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { mailAccountError } from "@/lib/server/mail-accounts";
import { getMailingListActivity } from "@/lib/server/mailing-lists";
export const runtime="nodejs";
export const GET=withRouteAuth(async(user,request,context:{params:Promise<{id:string}>})=>{
  const {id}=await context.params;
  const value=new URL(request.url).searchParams.get("offset") ?? "0";
  const offset=/^\d+$/.test(value)?Number(value):NaN;
  return NextResponse.json(await getMailingListActivity(user.id,id,offset),{headers:{"Cache-Control":"no-store"}});
},{mappers:[mailAccountError],fallback:{message:"Unable to load mailing-list messages."}});
