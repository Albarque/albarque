import type { EmailDraftSignature, EmailDraftingPreferences } from "./types";
import { appendEmailDraftSignature, emailDraftSignatureText, normalizeEmailDraftSignature, resolveReplyStyle, sanitizeDraftReplyBody } from "./manual-email-drafting-preferences";
export function isReplySalutation(line: string) {
  return /^(?:(?:hi|hello|dear|greetings|good (?:morning|afternoon|evening))\b.{0,100}|[^。！？!?\n]{1,60}(?:先生|様|さま|さん|教授|御中|老师|女士|先生)[,，:：]?|[^。！？!?\n]{1,60}[，,]\s*您好[！!，,]?|您好[,，:：]?)$/iu.test(line.trim());
}
export function replyGreeting(body: string) {
  return sanitizeDraftReplyBody(body).split("\n").find(line => line.trim())?.trim() ?? "";
}
export function normalizeReplyGreeting(body: string, fallback: string, exact?: string) {
  const lines = sanitizeDraftReplyBody(body).split("\n");
  const leading: Array<{index: number; text: string}> = [];
  const header: string[] = [];
  for (let i=0; i<lines.length; i++) {
    const text=lines[i].trim();
    if (!text) continue;
    if (!isReplySalutation(text)) {
      if (!leading.length && i < 6 && (/^[^。！？!?]{1,60}(?:大学|会社|研究所|センター|事務所|担当|部|課|室)$/u.test(text) || /^〒[0-9０-９-]+/u.test(text))) {header.push(lines[i]);continue;}
      break;
    }
    leading.push({index:i,text});
  }
  const specific = leading.find(row => /[一-鿿].*(?:先生|様|教授|御中|老师|女士)/u.test(row.text));
  const first = leading[0]?.text;
  const generic = first && (/^(?:hi|hello|dear|greetings|您好)[,，:：]?$/iu.test(first) || /\[(?:Name|名前|姓名|Recipient)\]/iu.test(first));
  const selected = exact || specific?.text || (generic ? fallback : first) || fallback;
  const clean = selected.replace(/(?:先生|教授)(?:様|さま)$/u, match => match.replace(/(?:様|さま)$/u,""));
  if (!leading.length) return clean ? `${clean}\n\n${body.trim()}` : body.trim();
  const last = leading.at(-1)!.index;
  const remaining=lines.slice(last+1).join("\n").trim();
  const opening = [...header,clean].filter(Boolean).join("\n");
  return remaining ? `${opening}\n\n${remaining}` : opening;
}
const englishClosing = /^(?:best(?: regards| wishes)?|kind regards|warm regards|regards|sincerely|cheers|thanks|thank you),?$/iu;
const localizedClosing = /^(?:(?:何卒|どうぞ|今後とも)?よろしく.{0,35}(?:。|ます)|敬具|謹白|草々|かしこ|此致|敬礼[！!]?|顺颂.{0,10}|祝.{0,10})$/u;
/** Only remove a confidently identified terminal signature; never scan quoted text. */
export function separateReplySignature(text: string, names: string[], defaultSignature: EmailDraftSignature, language: string, adaptClosing = true, generated = false) {
  const body = sanitizeDraftReplyBody(text);
  const freeform = defaultSignature.signatureText === undefined ? "" : emailDraftSignatureText(defaultSignature);
  if (freeform && (body === freeform || body.endsWith("\n" + freeform))) {
    return { body: body.slice(0, -freeform.length).trimEnd(), signature: defaultSignature, ambiguousSignature: false };
  }
  const lines = body.split("\n");
  while (lines.at(-1)?.trim()==="") lines.pop();
  const knownNames=new Set(names.filter(Boolean).map(name=>name.trim().toLowerCase()));
  let closing="";
  const last=lines.at(-1)?.trim() ?? "";
  const previousLine=lines.at(-2)?.trim() ?? "";
  const modelSignature = generated && Boolean(previousLine) && /^[\p{L}\p{M} .’-]{1,60}$/u.test(last) && (englishClosing.test(previousLine) || localizedClosing.test(previousLine) || previousLine===defaultSignature.closingPhrase);
  if (knownNames.has(last.toLowerCase()) || modelSignature) {
    lines.pop();
    while (lines.at(-1)?.trim()==="") lines.pop();
    const previous=lines.at(-1)?.trim() ?? "";
    if (englishClosing.test(previous) || localizedClosing.test(previous) || (previous && previous===defaultSignature.closingPhrase)) closing=lines.pop()!.trim();
  } else if (englishClosing.test(last) || localizedClosing.test(last) || (last && last===defaultSignature.closingPhrase)) {
    closing=lines.pop()!.trim();
  }
  const compatible=language==="en" ? englishClosing.test(closing) : !englishClosing.test(closing);
  return {
    ambiguousSignature: !generated && !knownNames.has(last.toLowerCase()) && !englishClosing.test(last) && !localizedClosing.test(last) && (englishClosing.test(previousLine) || localizedClosing.test(previousLine)),
    body: lines.join("\n").trim(),
    signature: { ...defaultSignature, signatureName: defaultSignature.signatureName, closingPhrase: adaptClosing && closing && compatible ? closing : defaultSignature.closingPhrase },
  };
}
export function prepareReplyPresentation(text: string, preferences: EmailDraftingPreferences, language: string, sender: string, fallbackGreeting: string, agentName?: string, previousSignature?: EmailDraftSignature, generated = false) {
  const style={...resolveReplyStyle(preferences, language, sender), ...(generated ? previousSignature ?? {} : {})};
  const names=[style.signatureName, preferences.signatureName, agentName ?? "", "Alba", "Albarque", "Mina", "Nova", "Ari", "Sora", previousSignature?.signatureName ?? "", ...Object.values(preferences.languageOverrides ?? {}).map(profile=>profile.signatureName ?? "")];
  const priorText = previousSignature?.disabled ? "" : previousSignature?.signatureText?.trim() ?? "";
  const body = sanitizeDraftReplyBody(text);
  const signature = normalizeEmailDraftSignature(generated && previousSignature ? previousSignature : style);
  const separated = priorText && (body === priorText || body.endsWith("\n" + priorText))
    ? { body: body.slice(0, -priorText.length).trimEnd(), signature, ambiguousSignature: false }
    : separateReplySignature(body, names, signature, style.language, !style.fixedClosing, generated);
  return { body: normalizeReplyGreeting(separated.body,fallbackGreeting,style.greeting), signature: separated.signature, ambiguousSignature: separated.ambiguousSignature };
}
export function renderReplyPresentation(body: string, signature?: EmailDraftSignature) {
  return appendEmailDraftSignature(body,signature);
}
