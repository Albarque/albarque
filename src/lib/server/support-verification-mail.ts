import { getEmailDomain, getResendFromEmail } from "./email-config";
import { extractEmailAddress } from "./email-routing";

export const SUPPORT_SUBJECT_PREFIX = "[Albarque support]";
export const SUPPORT_VERIFICATION_SUBJECT_PREFIX = "[Albarque support verification]";
export const SUPPORT_FORWARD_INTRO = "Forwarded support contact message received by Albarque.";
const automatedSender = /^(?:no[-_.]?reply|do[-_.]?not[-_.]?reply|notifications?|verification|accounts?|security)(?:[+._-][^@]+)?@/i;
const verificationSubject = /^(?:please )?(?:verify|confirm) (?:your |this )?(?:email(?: address)?|account)[.!]?$|^(?:your )?(?:[\w.-]+ )?(?:email verification(?: code)?|verification code|authentication code|sign[- ]in code|login code|one[- ]time (?:code|password))(?:(?: is)?[: ]+\d{4,8})?[.!]?$|^(?:メールアドレスの(?:確認|認証)|認証コード|验证您的电子邮件地址|电子邮件验证码|验证码)/iu;
const verificationInstructions = /\b(?:use|enter) (?:this|your|the following) code to (?:verify|confirm|sign in|log in)\b|\b(?:click|select|follow) (?:the |this )?(?:link|button)(?: below)? to (?:verify|confirm)\b/i;
type SupportMail = { from: string; subject: string; text: string; html?: string };
export function isSupportVerificationMail(mail: SupportMail, autoSubmitted?: string) {
  const automated = automatedSender.test(extractEmailAddress(mail.from))
    || Boolean(autoSubmitted && autoSubmitted.trim().toLowerCase() !== "no");
  if (verificationSubject.test(mail.subject.trim()) && (automated || verificationInstructions.test(mail.text))) return true;
  return automated && (verificationInstructions.test(mail.text) || /(?:verification|sign[ -]?in|login|one.time|authentication|security) (?:code|password)|認証コード|验证码/iu.test(mail.subject + " " + mail.text));
}
export function isSupportVerificationForward(mail: SupportMail) {
  const prefix = [SUPPORT_VERIFICATION_SUBJECT_PREFIX, SUPPORT_SUBJECT_PREFIX]
    .find((candidate) => mail.subject?.startsWith(candidate + " "));
  if (!prefix) return false;

  const domain = getEmailDomain().toLowerCase();
  const sender = extractEmailAddress(mail.from).toLowerCase();
  const supportAddress = "support@" + domain;
  const legacySender = extractEmailAddress(getResendFromEmail()).toLowerCase();
  if (sender !== supportAddress && sender !== legacySender && sender !== "manager@" + domain) return false;

  const [intro, fromLine, toLine, , , ...body] = mail.text.trimStart().split(/\r?\n/);
  if (intro !== SUPPORT_FORWARD_INTRO || !fromLine?.startsWith("From: ") ||
      !toLine?.startsWith("To: ") || !toLine.slice("To: ".length).split(",")
        .some((address) => extractEmailAddress(address).toLowerCase() === supportAddress)) return false;

  if (prefix === SUPPORT_VERIFICATION_SUBJECT_PREFIX && sender === supportAddress) return true;

  return isSupportVerificationMail({
    from: fromLine.slice("From: ".length),
    subject: mail.subject.slice(prefix.length + 1),
    text: body.join("\n"),
    html: mail.html
  });
}
