import { NextRequest, NextResponse } from "next/server";
import { getRelationshipDetail } from "@/lib/server/workspace-domain-store";
import { settleWorkspaceAction } from "@/lib/server/workspace-settlement";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { createSupabaseAdmin } from "@/lib/server/supabase-admin";
import { contactEmails, normalizeContactEmail } from "@/lib/contact-emails";
import { relationshipFollowUpStorageValue } from "@/lib/relationship-follow-ups";
import { relationshipColorTokenValue } from "@/components/relationships/relationship-frame-color";
export const runtime = "nodejs";
const HEX_COLOR = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const TOKEN_COLOR = /^--[a-z][a-z0-9-]*$/i;
export const GET = withRouteAuth(async (user, _request: NextRequest, context: { params: Promise<{ id: string }> }) => {
  const { id } = await context.params;
  return NextResponse.json(await getRelationshipDetail(user.id, id));
}, { fallback: (error) => NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: error instanceof Error && error.message.includes("not found") ? 404 : 500 }) });
export const PATCH = withRouteAuth(async (user, request: NextRequest, context: { params: Promise<{ id: string }> }) => {
  const { id } = await context.params;
  const payload = (await request.json().catch(() => ({}))) as { color?: unknown;emailAction?:unknown;email?:unknown;nextFollowUpAt?:unknown };
  if (payload.nextFollowUpAt !== undefined) {
    if (payload.nextFollowUpAt !== null && typeof payload.nextFollowUpAt !== "string") {
      return NextResponse.json({ error: "Follow-up must be a date or null." }, { status: 400 });
    }
    let nextFollowUpAt: string | null;
    try {
      nextFollowUpAt = payload.nextFollowUpAt === null ? null : relationshipFollowUpStorageValue(payload.nextFollowUpAt);
    } catch {
      return NextResponse.json({ error: "Follow-up must be a valid date in YYYY-MM-DD format." }, { status: 400 });
    }
    const { result } = await settleWorkspaceAction(user.id, {
      action: "apply",
      mutation: { kind: "update_contact", contactId: id, patch: { nextFollowUpAt } }
    }, { provenance: "manual" });
    return NextResponse.json(result);
  }
  if(payload.emailAction!==undefined) {
    try {
      if(!["add","primary","remove"].includes(String(payload.emailAction)))throw new Error("Invalid email action.");
      const email=normalizeContactEmail(payload.email);
      const {relationship:contact}=await getRelationshipDetail(user.id,id);
      const addresses=contactEmails(contact);const db=createSupabaseAdmin();
      if(payload.emailAction==="remove") {
        if(email===(contact.primaryEmailNormalized??contact.email)?.toLowerCase())throw new Error("Choose another primary address before removing this one.");
        const {error}=await db.from("workspace_contact_identities").delete().eq("user_id",user.id).eq("contact_id",id).eq("identity_type","email").eq("identity_value",email);if(error)throw new Error(error.message);
      } else {
        if(payload.emailAction==="primary"&&!addresses.includes(email))throw new Error("Add this address before making it primary.");
        if(addresses.length>=20&&!addresses.includes(email))throw new Error("This contact already has 20 email addresses.");
        const primary=payload.emailAction==="primary"||!(contact.primaryEmailNormalized??contact.email)?email:(contact.primaryEmailNormalized??contact.email)!;
        const identityValues=new Set((contact.identities??[]).filter(i=>i.type==="email").map(i=>i.value.toLowerCase()));
        const added=[...new Set([...addresses,email])].filter(value=>!identityValues.has(value));
        await settleWorkspaceAction(user.id,{action:"apply",mutation:{kind:"update_contact",contactId:id,patch:{email:primary,primaryEmailNormalized:primary,identities:added.map(value=>({type:"email",value,source:"user_explicit",verified:true}))}}},{provenance:"manual",db});
      }
      return NextResponse.json(await getRelationshipDetail(user.id,id));
    }catch(error){return NextResponse.json({error:error instanceof Error?error.message:"Could not save email addresses."},{status:409});}
  }
  const color = payload.color;
  if (color !== null && typeof color !== "string") {
    return NextResponse.json({ error: "color must be a string token or null" }, { status: 400 });
  }
  // Palette colors are stored as `--token`; bare names from older clients are normalized.
  const storedColor = typeof color === "string" ? relationshipColorTokenValue(color) ?? color.trim() : null;
  if (typeof storedColor === "string" && !(HEX_COLOR.test(storedColor) || TOKEN_COLOR.test(storedColor))) {
    return NextResponse.json({ error: "color must be a hex code (#abc, #aabbcc, #aabbccdd) or a palette token like --green" }, { status: 400 });
  }
  const patch: { color?: string | null } = { color: storedColor };
  const { result } = await settleWorkspaceAction(user.id, {
    action: "update_contact",
    contactId: id,
    patch
  }, { provenance: "manual" });
  return NextResponse.json(result);
});
