import { NextResponse } from "next/server";
import { configureSmtp, smtpSettings } from "@/lib/server/independent-smtp";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { mailAccountError, requireMailAccounts } from "@/lib/server/mail-accounts";
export const runtime = "nodejs";
const options = {mappers:[mailAccountError], fallback:{message:"Unable to update outgoing mail settings."}};
export const GET = withRouteAuth(async user => {
  requireMailAccounts();
  if (process.env.ALBARQUE_INDEPENDENT_SMTP !== "true") return NextResponse.json({error:"Independent SMTP is disabled."},{status:404});
  return NextResponse.json(await smtpSettings(user.id),{headers:{"Cache-Control":"no-store"}});
},options);
export const POST = withRouteAuth(async (user,request) => {
  requireMailAccounts();
  if (process.env.ALBARQUE_INDEPENDENT_SMTP !== "true") return NextResponse.json({error:"Independent SMTP is disabled."},{status:404});
  const data = await configureSmtp(user.id,await request.json());
  return NextResponse.json(data ?? {ok:true});
},options);
