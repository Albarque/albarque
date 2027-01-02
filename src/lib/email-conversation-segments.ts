import { splitEmailThreadText } from "./email-thread-segments";
/** Display only: does not change latestEmailText or triage/assessment input. */
export function displayEmailSegments(body: string) {
  const localized: Array<{
    label: string;
    email: string;
    date: string;
    header: string;
  }> = [];
  const rewritten = body
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => {
      const clean = line.replace(/^\s*(?:>\s*)*/, "");
      const m = clean.match(
        /^(?:在\s*)?(\d{4}年\d{1,2}月\d{1,2}日.*?\d{1,2}:\d{2})\s*[,，]?\s*(.+?)\s*<([^<>\s]+@[^<>\s]+)>\s*(?:[:：]|(?:さんは書きました|さんが書きました|写道|寫道)\s*[:：])\s*$/,
      );
      if (!m)
        return line
          .replace(/^(\s*(?:>\s*)*)(发件人|寄件者|差出人)\s*[:：]/, "$1From:")
          .replace(
            /^(\s*(?:>\s*)*)(发送时间|寄件日期|送信(?:日時)?)\s*[:：]/,
            "$1Sent:",
          )
          .replace(/^(\s*(?:>\s*)*)(收件人|收件者|宛先)\s*[:：]/, "$1To:")
          .replace(/^(\s*(?:>\s*)*)(主题|主旨|件名)\s*[:：]/, "$1Subject:");
      localized.push({
        label: m[2].trim(),
        email: m[3],
        date: m[1],
        header: clean,
      });
      return `On ${m[1]}, ${m[2]} <${m[3]}> wrote:`;
    })
    .join("\n");
  return splitEmailThreadText(rewritten.replace(/<mailto:/gi, "<"), { preserveInlineReplies: true }).map((s) => {
    const local = localized.find(
      (h) => s.headerText?.includes(h.email) && s.headerText?.includes(h.date),
    );
    // Parse identity and clock separately. Numeric dates and mailto links in
    // Gmail/Apple headers must never become part of the sender's name.
    const onHeader = s.headerText?.match(/^[ >]*On\s+(.+?)\s+wrote:\s*$/i)?.[1];
    const address = onHeader?.match(
      /<\s*(?:mailto:)?([^<>\s]+@[^<>\s]+)>|([\w.+-]+@[\w.-]+)/i,
    );
    const prefix = address
      ? onHeader!.slice(0, address.index).trim()
      : onHeader;
    const clock = prefix?.match(
      /^(.*?\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AP]M)?(?:\s*(?:UTC|GMT|[ECMP][SD]T|JST|[+-]\d{2}:?\d{2}))?)[,\s]+(.+)$/i,
    );
    const sender = clock?.[2]?.trim().replace(/^[,"'\s*<>_]+|["'\s*<>_]+$/g, "");
    const rawDate =
      s.headerText?.match(/(?:^|\n)[ >]*(?:Sent|Date):\s*(.+)/i)?.[1] ??
      clock?.[1]?.replace(/[,\s]+$/, "") ??
      onHeader?.split(s.fromLabel || "<")[0]?.replace(/[,\s]+$/, "");
    const explicitZone = /(?:\b(?:UTC|GMT)|[+-]\d{2}:?\d{2}|\dZ)\s*$/i.test(
      rawDate ?? "",
    );
    const parsed = explicitZone
      ? Date.parse((rawDate ?? "").replace(/\bat\b/gi, ""))
      : NaN;
    return {
      ...s,
      bodyText:
        s.id === "current"
          ? s.bodyText
          : s.bodyText.replace(/^[ \t]*(?:>[ \t]?)+/gm, "").trim(),
      ...(s.id !== "current"
        ? {
            fromLabel: sender || s.fromLabel,
            fromEmail: address?.[1] || address?.[2] || s.fromEmail,
            occurredAt: Number.isFinite(parsed)
              ? new Date(parsed).toISOString()
              : undefined,
            dateLabel: rawDate || undefined,
          }
        : {}),
      ...(local
        ? {
            fromLabel: local.label,
            fromEmail: local.email,
            occurredAt: undefined,
            dateLabel: local.date,
            headerText: local.header,
          }
        : {}),
    };
  });
}
