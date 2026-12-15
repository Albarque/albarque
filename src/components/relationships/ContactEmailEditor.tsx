"use client";
import { useProductTransport } from "@/lib/product-transport/context";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { contactEmails } from "@/lib/contact-emails";
import type { WorkspaceContact } from "@/lib/types";
export function ContactEmailEditor({contact,onSaved}:{contact:WorkspaceContact;onSaved:()=>Promise<void>}) {
  const { relationships } = useProductTransport();
 const t=useTranslations("managerConversation.updates.actions");const [value,setValue]=useState("");const [error,setError]=useState("");const [busy,setBusy]=useState(false);
 async function save(emailAction:"add"|"primary"|"remove",email:string){setBusy(true);setError("");try{const r=await relationships.patchEmail(contact.id,{emailAction,email});if(!r.ok)throw new Error(r.error??t("error"));setValue("");await onSaved();}catch(e){setError(e instanceof Error?e.message:t("error"));}finally{setBusy(false);}}
 const primary=(contact.primaryEmailNormalized??contact.email)?.toLowerCase();
 return <section className="om-relationship-email-editor" aria-label={t("emails")}><ul className="updates-contact-emails">{contactEmails(contact).map(email=><li key={email}><span>{email}</span>{email===primary?<small>{t("primary")}</small>:<><button className="om-text-button" disabled={busy} onClick={()=>void save("primary",email)}>{t("makePrimary")}</button><button className="om-text-button" disabled={busy} onClick={()=>void save("remove",email)}>{t("removeEmail")}</button></>}</li>)}</ul><form onSubmit={e=>{e.preventDefault();void save("add",value);}} className="updates-email-add"><label>{t("addEmail")}<input className="om-input" type="email" required value={value} onChange={e=>setValue(e.target.value)} disabled={busy}/></label><button className="om-button om-button-secondary" disabled={busy||!value.trim()}>{t("addEmail")}</button></form>{error?<p role="alert">{error}</p>:null}</section>;
}
