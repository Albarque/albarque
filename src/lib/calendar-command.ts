import { hasLegacyContextualChatEvidence } from "./contextual-chat";
/** Only the user's current message grants authority; source evidence does not. */
export function isExplicitCalendarCommand(message: string): boolean {
  if (hasLegacyContextualChatEvidence(message)) return false;
  const text = message.trim().toLowerCase();
  if (/不要|别|別|无需|無需|しない|しなく|しません/.test(text)) return false;
  if (/^(?:请|請|帮我|幫我|麻烦|麻煩|把|将|將|添加|加入|新增|安排|保存|更新|修改)/.test(text) && /(?:添加|加入|新增|安排|保存|更新|修改).*日[历曆]|日[历曆].*(?:添加|加入|新增|安排|保存|更新|修改)/.test(text)) return true;
  if (/カレンダー(?:に|へ).{0,20}(?:追加|登録|保存|変更|更新)/.test(text) && !/[?？]/.test(text)) return true;
  if (/\b(don['’]?t|do not|never|not yet|perhaps|should (?:i|we)|if (?:i|we|you))\b/.test(text)) return false;
  // "Maybe just add as a whole day event" chooses a way to execute an
  // existing request. A tentative "maybe add" remains a suggestion.
  const commandText = text.replace(/^maybe just (?=add\b[^.!?\n]*\b(?:all|whole)[ -]day event\b)/, "just ");
  if (/\bmaybe\b/.test(commandText)) return false;
  const command = /^(?:(?:can|could|would|will) you\s+)?(?:please\s+)?(?:just\s+)?(?:add|put|schedule|create|save|update|change|move)\b[^.!?\n]*(?:\bcalendar\b|\b(?:all|whole)[ -]day event\b)/;
  if (command.test(commandText)) return true;
  // A first-person context clause may precede the imperative. Do not grant
  // authority to third-person requests, quoted text, or reported speech.
  return /^i (?:am|['’]m|have|already|submitted|completed|confirmed|sent|will)\b/.test(commandText)
    && !/["“”>]|\b(?:says?|said|told|wrote|quoted?)\b/.test(commandText)
    && command.test(commandText.split(/[,;\n]/).at(-1)!.trim());
}
