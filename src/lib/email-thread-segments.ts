export type EmailThreadTextSegment = {
  id: string;
  bodyText: string;
  headerText?: string;
  fromLabel?: string;
  fromEmail?: string;
  occurredAt?: string;
};
type HeaderMatch = {
  index: number;
  length: number;
  headerText: string;
  fromLabel?: string;
  fromEmail?: string;
  occurredAt?: string;
};
const onWrotePattern = /(^|\n)([ \t>]*)On\s+([^\n]+?(?:\n(?![ \t>]*(?:\*?(?:From|Sent|Date|To|Cc|Bcc|Subject|Reply-To)\*?:|[ \t>]*$))[^\n]{1,100}){0,3}?)(?:[ \t\u00a0]+|\n[ \t>]*)wrote:\s*(?=\n|$)/gim;
const outlookOriginalPattern = /(^|\n)([ \t>]*)(?:-{2,}\s*(?:Original Message|Forwarded Message)\s*-{2,}|Begin forwarded message:)\s*(?=\n|$)/gim;
const outlookFromPattern = /(^|\n)([ \t>]*)\*?From\*?:[ \t]*/gim;
const outlookHeaderFieldPattern = /^[ \t>]*\*?(?:From|Sent|Date|To|Cc|Bcc|Subject|Reply-To)\*?:[ \t]*\*?/i;
const outlookSecondaryHeaderPattern = /^[ \t>]*\*?(?:Sent|Date|To|Cc|Bcc|Subject|Reply-To)\*?:[ \t]*\*?/i;
const outlookDividerLinePattern = /^[ \t>]*(?:[_-]{5,}|-{2,}\s*(?:Original Message|Forwarded Message)\s*-{2,}|Begin forwarded message:)[ \t]*$/i;
const blankQuoteLinePattern = /^[ \t>]*$/;
const emailAddressPattern = /<([^<>@\s]+@[^<>\s]+)>|([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})/i;
const emailAddressGlobalPattern = new RegExp(emailAddressPattern.source, "gi");
function stripTrailingQuoteDividers(value: string) {
  const lines = value.replace(/\r\n?/g, "\n").split("\n");
  while (
    lines.length > 0 &&
    (blankQuoteLinePattern.test(lines[lines.length - 1]) ||
      outlookDividerLinePattern.test(lines[lines.length - 1]))
  ) {
    lines.pop();
  }
  return lines.join("\n").trim();
}
export function splitEmailThreadText(bodyText: string, { preserveInlineReplies = false } = {}): EmailThreadTextSegment[] {
  const normalized = bodyText.replace(/\r\n?/g, "\n");
  let matches = findHeaderMatches(normalized);
  if (preserveInlineReplies) {
    // An unquoted answer after a quoted line belongs to the current reply.
    // Only headers after the last such answer can start folded history.
    const lastInline = matches.findLastIndex((match, i) =>
      /^[ \t]*>[^\n]*\n[\s\S]*?^[ \t]*[^\s>]/m.test(
        normalized.slice(match.index + match.length, matches[i + 1]?.index),
      ),
    );
    matches = matches.slice(lastInline + 1);
  }
  if (matches.length === 0) {
    return [{ id: "current", bodyText }];
  }

  const segments: EmailThreadTextSegment[] = [];
  const currentBody = stripTrailingQuoteDividers(normalized.slice(0, matches[0].index));
  if (currentBody) {
    segments.push({ id: "current", bodyText: currentBody });
  }

  matches.forEach((match, index) => {
    const next = matches[index + 1];
    const body = stripTrailingQuoteDividers(normalized.slice(match.index + match.length, next?.index));
    if (!body) return;
    segments.push({
      id: `quoted-${index + 1}`,
      bodyText: body,
      headerText: match.headerText,
      fromLabel: match.fromLabel,
      fromEmail: match.fromEmail,
      occurredAt: match.occurredAt
    });
  });

  return segments.length > 0 ? segments : [{ id: "current", bodyText }];
}
function findHeaderMatches(bodyText: string): HeaderMatch[] {
  const matches = [
    ...findOnWroteHeaders(bodyText),
    ...findOutlookHeaders(bodyText)
  ].sort((left, right) => left.index - right.index);

  const deduped: HeaderMatch[] = [];
  for (const match of matches) {
    const previous = deduped[deduped.length - 1];
    if (!previous || match.index >= previous.index + previous.length) {
      deduped.push(match);
    }
  }
  return deduped;
}
function findOnWroteHeaders(bodyText: string): HeaderMatch[] {
  const matches: HeaderMatch[] = [];
  onWrotePattern.lastIndex = 0;
  for (const match of bodyText.matchAll(onWrotePattern)) {
    const leading = match[1] ?? "";
    const prefix = match[2] ?? "";
    const rawSpan = match[3] ?? "";
    if (rawSpan.includes("\n") && !/\d/.test(rawSpan)) continue;
    const headerStart = (match.index ?? 0) + leading.length;
    const headerText = stripQuotePrefix(match[0].slice(leading.length).trim(), prefix)
      .replace(/\s*\n\s*/g, " ")
      .trim();
    const flattenedTarget = stripQuotePrefix(rawSpan, prefix).replace(/\s*\n\s*/g, " ").trim();
    const parsed = parseOnWroteHeader(flattenedTarget);
    matches.push({
      index: headerStart,
      length: match[0].length - leading.length,
      headerText,
      fromLabel: parsed.fromLabel,
      fromEmail: parsed.fromEmail,
      occurredAt: parsed.occurredAt
    });
  }
  return matches;
}
function parseOnWroteHeader(value: string) {
  const emailMatch = value.match(emailAddressPattern);
  if (!emailMatch || emailMatch.index == null) {
    const identity = parseSenderIdentity(value);
    return { ...identity, occurredAt: parseDateValue(value) };
  }

  const fromEmail = emailMatch[1] ?? emailMatch[2];
  const beforeEmail = value.slice(0, emailMatch.index).trim();
  const label = extractSenderLabelFromOnWrotePrefix(beforeEmail);
  const datePrefix = label ? beforeEmail.slice(0, Math.max(0, beforeEmail.lastIndexOf(label))).trim().replace(/,\s*$/, "") : beforeEmail;

  return {
    fromLabel: label || fromEmail,
    fromEmail,
    occurredAt: parseDateValue(datePrefix)
  };
}
function extractSenderLabelFromOnWrotePrefix(value: string) {
  const afterTime = value.match(/(?:^|,\s*)(?:at\s+)?\d{1,2}:\d{2}(?:\s*[AP]M)?(?:\s*[A-Z]{2,4})?,\s*(.+)$/i)?.[1];
  if (afterTime) return cleanSenderLabel(afterTime);

  const afterLongDate = value.match(/^[A-Z][a-z]{2,9}\s+\d{1,2},\s+\d{4},\s*(.+)$/)?.[1];
  if (afterLongDate) return cleanSenderLabel(afterLongDate);

  const afterIsoDate = value.match(/^\d{4}-\d{2}-\d{2},?\s*(.+)$/)?.[1];
  if (afterIsoDate) return cleanSenderLabel(afterIsoDate);

  const afterLastComma = value.includes(",") ? value.slice(value.lastIndexOf(",") + 1) : value;
  return cleanSenderLabel(afterLastComma);
}
function rewindPrecedingDividerLines(bodyText: string, headerIndex: number): number {
  let cursor = headerIndex;
  while (cursor > 0) {
    // lastIndexOf clamps a negative start to 0, so at cursor 1 it would find a newline
    // at index 0 and report the "previous" line as starting at the cursor itself. A body
    // that begins with a blank line then never moved the cursor and looped forever.
    const prevBreak = cursor >= 2 ? bodyText.lastIndexOf("\n", cursor - 2) : -1;
    const lineStart = prevBreak >= 0 ? prevBreak + 1 : 0;
    if (lineStart >= cursor) break;
    const line = bodyText.slice(lineStart, cursor).replace(/\n$/, "");
    if (outlookDividerLinePattern.test(line) || blankQuoteLinePattern.test(line)) {
      cursor = lineStart;
      continue;
    }
    break;
  }
  return cursor;
}
function cleanHeaderBlockText(value: string) {
  const folded: string[] = [];
  for (const rawLine of value.split("\n")) {
    const line = rawLine
      .replace(/^\*?([A-Za-z-]+)\*?:\s*\*?/, "$1: ")
      .replace(/\*(?=\s*$)/, "")
      .trim();
    if (!line) continue;
    if (/^(?:From|Sent|Date|To|Cc|Bcc|Subject|Reply-To):/i.test(line)) {
      folded.push(line);
    } else if (folded.length > 0) {
      folded[folded.length - 1] = `${folded[folded.length - 1]} ${line}`;
    } else {
      folded.push(line);
    }
  }
  return folded.join("\n").replace(/\u00a0/g, " ");
}
function findOutlookHeaders(bodyText: string): HeaderMatch[] {
  const candidates = new Map<number, HeaderMatch>();
  outlookOriginalPattern.lastIndex = 0;
  for (const match of bodyText.matchAll(outlookOriginalPattern)) {
    const leading = match[1] ?? "";
    const rawIndex = (match.index ?? 0) + leading.length;
    const headerStart = rawIndex + match[0].length - leading.length;
    const header = parseOutlookHeaderBlock(bodyText, headerStart, true);
    if (header) {
      const startIndex = rewindPrecedingDividerLines(bodyText, rawIndex);
      const rawHeader = bodyText.slice(headerStart, header.end).trim();
      candidates.set(startIndex, {
        index: startIndex,
        length: header.end - startIndex,
        headerText: cleanHeaderBlockText(stripQuotePrefix(rawHeader, match[2] ?? "")),
        fromLabel: header.fromLabel,
        fromEmail: header.fromEmail,
        occurredAt: header.occurredAt
      });
    }
  }

  outlookFromPattern.lastIndex = 0;
  for (const match of bodyText.matchAll(outlookFromPattern)) {
    const leading = match[1] ?? "";
    const rawIndex = (match.index ?? 0) + leading.length;
    if (
      Array.from(candidates.values()).some(
        (existing) => rawIndex >= existing.index && rawIndex < existing.index + existing.length,
      )
    ) {
      continue;
    }
    const header = parseOutlookHeaderBlock(bodyText, rawIndex, false);
    if (header) {
      const startIndex = rewindPrecedingDividerLines(bodyText, rawIndex);
      const rawHeader = bodyText.slice(rawIndex, header.end).trim();
      candidates.set(startIndex, {
        index: startIndex,
        length: header.end - startIndex,
        headerText: cleanHeaderBlockText(stripQuotePrefix(rawHeader, match[2] ?? "")),
        fromLabel: header.fromLabel,
        fromEmail: header.fromEmail,
        occurredAt: header.occurredAt
      });
    }
  }

  return Array.from(candidates.values());
}
function isHeaderValueContinuation(
  lastHeaderKey: string,
  currentHeaderHasValue: boolean,
  line: string,
  nextLine?: string,
) {
  if (blankQuoteLinePattern.test(line) || outlookHeaderFieldPattern.test(line) || outlookDividerLinePattern.test(line)) {
    return false;
  }
  const stripped = line.replace(/^[ \t>]+/, "").trim();
  if (!stripped || stripped.length > 160) return false;
  if (/^On\s+.+\s+wrote:\s*$/i.test(stripped)) return false;

  if (!currentHeaderHasValue) {
    return !/[。！？!?]$/.test(stripped);
  }
  if (lastHeaderKey === "from") {
    return /@|<mailto:|^[ \t>]*</i.test(stripped) || Boolean(nextLine && outlookHeaderFieldPattern.test(nextLine) && stripped.length < 80);
  }
  if (lastHeaderKey === "to" || lastHeaderKey === "cc" || lastHeaderKey === "bcc") {
    return (
      stripped.length <= 140 &&
      (/@/.test(stripped) || /^[ \t>]*[ \t]+\S/.test(line) || /^[<"']/.test(stripped) || /[;,]\s*$/.test(stripped))
    );
  }
  if (lastHeaderKey === "sent" || lastHeaderKey === "date") {
    return (
      stripped.length < 60 &&
      !/[。！？.!?]$/.test(stripped) &&
      (/\d{1,2}:\d{2}|\b(?:19|20)\d{2}\b|\b[AP]M\b|\b(?:UTC|GMT|JST)\b/i.test(stripped) ||
        Boolean(nextLine && outlookHeaderFieldPattern.test(nextLine)))
    );
  }
  if (lastHeaderKey === "subject" || lastHeaderKey === "reply-to") {
    if (nextLine && outlookHeaderFieldPattern.test(nextLine)) return stripped.length < 100;
    return (
      stripped.length < 60 &&
      nextLine !== undefined &&
      blankQuoteLinePattern.test(nextLine) &&
      !/[。！？.!?]$/.test(stripped) &&
      !/^(?:Dear|Hi|Hello|[^\s。、]+(?:先生|さん|様))\b/i.test(stripped)
    );
  }
  return false;
}
function parseOutlookHeaderBlock(bodyText: string, index: number, allowLeadingFields = false) {
  const rest = bodyText.slice(index);
  const lines = rest.split("\n");
  let lineIndex = 0;
  let offset = 0;

  while (lineIndex < lines.length && blankQuoteLinePattern.test(lines[lineIndex])) {
    offset += lines[lineIndex].length + 1;
    lineIndex++;
  }

  if (lineIndex >= lines.length) return undefined;
  const firstPattern = allowLeadingFields
    ? outlookHeaderFieldPattern
    : /^[ \t>]*\*?From\*?:/i;
  if (!firstPattern.test(lines[lineIndex])) {
    return undefined;
  }

  const firstKey = lines[lineIndex].match(/^[ \t>]*\*?([a-z-]+)\*?:/i)?.[1]?.toLowerCase() ?? "";
  let firstHasVal = Boolean(lines[lineIndex].replace(/^[ \t>]*\*?[a-z-]+\*?:[ \t]*\*?/i, "").replace(/\*+$/, "").trim());
  let seenFrom = firstKey === "from";
  let hasSecondaryHeader = outlookSecondaryHeaderPattern.test(lines[lineIndex]);
  const headerLines: string[] = [lines[lineIndex]];
  let lastHeaderKey = firstKey;
  let currentHeaderHasValue = firstHasVal;
  let lastHeaderEndOffset = offset + lines[lineIndex].length;
  offset = lastHeaderEndOffset + 1;
  lineIndex++;

  while (lineIndex < lines.length && headerLines.length < 30) {
    const line = lines[lineIndex];
    if (outlookHeaderFieldPattern.test(line)) {
      const key = line.match(/^[ \t>]*\*?([a-z-]+)\*?:/i)?.[1]?.toLowerCase() ?? "";
      if (key === "from") {
        if (seenFrom) break;
        seenFrom = true;
      } else if (outlookSecondaryHeaderPattern.test(line)) {
        hasSecondaryHeader = true;
      }
      lastHeaderKey = key;
      currentHeaderHasValue = Boolean(
        line.replace(/^[ \t>]*\*?[a-z-]+\*?:[ \t]*\*?/i, "").replace(/\*+$/, "").trim(),
      );
      headerLines.push(line);
      lastHeaderEndOffset = offset + line.length;
      offset = lastHeaderEndOffset + 1;
      lineIndex++;
      continue;
    }
    if (isHeaderValueContinuation(lastHeaderKey, currentHeaderHasValue, line, lines[lineIndex + 1])) {
      currentHeaderHasValue = true;
      headerLines.push(line);
      lastHeaderEndOffset = offset + line.length;
      offset = lastHeaderEndOffset + 1;
      lineIndex++;
      continue;
    }
    if (blankQuoteLinePattern.test(line)) {
      const nextLine = lines[lineIndex + 1];
      if (
        nextLine !== undefined &&
        (outlookSecondaryHeaderPattern.test(nextLine) ||
          (!seenFrom && /^[ \t>]*\*?From\*?:/i.test(nextLine)) ||
          (!currentHeaderHasValue && isHeaderValueContinuation(lastHeaderKey, false, nextLine, lines[lineIndex + 2])))
      ) {
        offset += line.length + 1;
        lineIndex++;
        continue;
      }
      break;
    }
    break;
  }

  if (!seenFrom || !hasSecondaryHeader) return undefined;

  const block = cleanHeaderBlockText(headerLines.map((l) => l.replace(/^[ \t>]+/, "")).join("\n"));
  const fromLine = block.match(/^From:\s*(.+)$/im)?.[1]?.replace(/^\*+|\*+$/g, "").trim();
  if (!fromLine) return undefined;
  const dateLine = block.match(/^(?:Sent|Date):\s*(.+)$/im)?.[1]?.replace(/^\*+|\*+$/g, "").trim();
  const identity = parseSenderIdentity(fromLine);
  let end = index + lastHeaderEndOffset;
  if (lines[lineIndex] !== undefined && blankQuoteLinePattern.test(lines[lineIndex])) {
    end = index + offset + lines[lineIndex].length;
  }
  return {
    end,
    fromLabel: identity.fromLabel,
    fromEmail: identity.fromEmail,
    occurredAt: dateLine ? parseDateValue(dateLine) : undefined
  };
}
function parseSenderIdentity(value: string) {
  const cleaned = value
    .replace(/<mailto:[^>\s]+>/gi, "")
    .replace(/\*+|(?<![A-Za-z0-9.+-])_+|_+(?![A-Za-z0-9.+-])/g, "");
  const emailMatch = cleaned.match(emailAddressPattern);
  const fromEmail = emailMatch?.[1] ?? emailMatch?.[2];
  const fromLabel = cleanSenderLabel(cleaned
    .replace(emailAddressGlobalPattern, "")
    .replace(/\s*wrote:\s*$/i, "")
  );

  return {
    fromLabel: fromLabel || fromEmail,
    fromEmail
  };
}
function parseDateValue(value: string) {
  if (!value.trim()) return undefined;
  const date = new Date(value.replace(/\bat\b/gi, "").trim());
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}
function stripQuotePrefix(value: string, prefix: string) {
  if (!prefix.includes(">")) return value;
  return value.replace(/^[ \t>]+/gm, "").trim();
}
function cleanSenderLabel(value: string) {
  return value
    .replace(/^[\s"',“”*<>_]+|[\s"',“”*<>_]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
