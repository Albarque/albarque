import { NextRequest, NextResponse } from "next/server";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { createSupabaseAdmin } from "@/lib/server/supabase-admin";
export const runtime="nodejs";
export const GET=withRouteAuth(async(user,_request:NextRequest,context:{params:Promise<{id:string}>})=>{
 const {id}=await context.params,db=createSupabaseAdmin();
 const contact=await db.from("workspace_contacts").select("id").eq("user_id",user.id).eq("id",id).maybeSingle();if(contact.error||!contact.data)return NextResponse.json({error:"Relationship not found"},{status:404});
 const {data,error}=await db.from("workspace_mutation_audit_events").select("id,source_type,command_text,undo_payload,created_at,undone_at").eq("user_id",user.id).contains("applied_refs",JSON.stringify([{objectType:"relationship",objectId:id}])).order("created_at",{ascending:false}).limit(50);
 if(error)throw new Error(error.message);
 return NextResponse.json({events:(data??[]).filter(e=>e.undo_payload?.contactReconciliation).map(e=>({id:e.id,automatic:e.source_type==="system",reason:e.command_text,createdAt:e.created_at,undoneAt:e.undone_at,canUndo:!e.undone_at&&!e.undo_payload.identityAddedEmail,before:e.undo_payload.before,after:e.undo_payload.after,sources:(e.undo_payload.sources??[]).map((s:{kind:string;id:string})=>({kind:s.kind,id:s.id}))}))});
});
export const POST=withRouteAuth(async(user,request:NextRequest,context:{params:Promise<{id:string}>})=>{
 const {id}=await context.params,{auditEventId}=await request.json();const db=createSupabaseAdmin();
 const event=await db.from("workspace_mutation_audit_events").select("id").eq("user_id",user.id).eq("id",auditEventId).contains("applied_refs",JSON.stringify([{objectType:"relationship",objectId:id}])).maybeSingle();if(!event.data)return NextResponse.json({error:"Update not found"},{status:404});
 const {data,error}=await db.rpc("om_undo_contact_reconciliation",{p_user_id:user.id,p_audit_id:auditEventId});if(error)return NextResponse.json({error:error.message},{status:409});return NextResponse.json({undone:data});
});
