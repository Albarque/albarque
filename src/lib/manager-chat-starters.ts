import { localizedCopy } from "./preferences";
/** Only prompts with the direct, owner-scoped calendar answer path belong here. */
export function managerChatStarters(locale: string) {
  return [
    { id: "today", label: localizedCopy(locale, "Today's schedule", "今天的日程", "今日の予定"),
      prompt: localizedCopy(locale, "What's on my calendar today?", "我今天有什么安排？", "今日の予定を教えて") },
    { id: "week", label: localizedCopy(locale, "This week's schedule", "本周的日程", "今週の予定"),
      prompt: localizedCopy(locale, "What is my schedule this week?", "我本周有什么安排？", "今週の予定を教えて") },
  ];
}
