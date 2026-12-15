import { splitEmailThreadText } from "./email-thread-segments";
/** Requests in earlier messages are context, not new instructions to the recipient. */
export function latestEmailText(text: string): string {
  const current = splitEmailThreadText(text).find(segment => segment.id === "current")?.bodyText ?? "";
  return current
    .split(/\n[^\n]*(?:さんは書きました|さんが書きました|写道[：:]|寫道[：:])[^\n]*\n/)[0]
    .split("\n")
    .filter(line => !/^\s*>/.test(line))
    .join("\n")
    .trim();
}
