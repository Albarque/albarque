"use client";
import { useInputsChanged } from "@/lib/use-render-inputs";
import { useEffect, useMemo, useRef, useState } from "react";
import { ReactFlow, Background, Controls, Handle, Position, MarkerType, type Node, type NodeProps, type Edge, type ReactFlowInstance } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { Expand, Scan, Link2, Quote } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { conversationParent, conversationReplies, emailPeople } from "@/lib/email-conversation";
import { graphParticipantLabel, temporalConversationGraph, conversationStory, conversationGraphRowHeight } from "@/lib/email-conversation-graph";
import type { EmailConversationMessage } from "@/lib/types";
type Recipient = { email: string; label: string; detail: string; activate: () => void };
type Data = {
  label: string;
  detail: string;
  recipient?: string;
  recipientDirection?: string;
  extraRecipients?: number;
  selected: boolean;
  opened?: boolean;
  quoteLabel?: string;
  openedLabel?: string;
  readingLabel?: string;
  conflictLabel?: string;
  messageId?: string;
  time?: number;
  untimed?: boolean;
  activate: () => void;
  recipients?: Recipient[];
  recipientLabel?: string;
  actions?: { id: string; sender: string; text: string; summary: boolean }[];
  sourceLabel?: string;
  summaryLabel?: string;
};
function ConversationNode({ data }: NodeProps<Node<Data>>) {
  return <>
    <Handle type="target" position={Position.Top} />
    <div data-message-id={data.messageId} data-time={data.time}
      className={`email-conversation-node email-message-node ${data.quoteLabel ? "is-quoted" : ""} ${data.selected ? "is-selected" : ""} ${data.opened ? "is-opened" : ""}`}>
      <button className="email-message-node-open" onClick={data.activate} type="button">
        {(data.quoteLabel || data.opened || data.selected) && <span className="email-graph-markers">
          {data.quoteLabel && <span className="email-graph-quote-label"><Quote size={13} aria-hidden="true" />{data.quoteLabel}</span>}
          {data.opened && <span className="email-graph-opened-label">{data.openedLabel}</span>}
          {data.selected && <span className="email-graph-reading-label">{data.readingLabel}</span>}
        </span>}
        <span className="email-message-node-route">
          <strong>{data.label}</strong>
          <span aria-hidden="true">→</span>
          <span className="om-sr-only"> {data.recipientDirection} </span>
          <strong>{data.recipient}{!!data.extraRecipients && <span className="email-message-node-extra"> +{data.extraRecipients}</span>}</strong>
        </span>
        <small>{data.detail}</small>
        {data.conflictLabel && <small className="email-graph-clock-conflict">{data.conflictLabel}</small>}
      </button>
      {!!data.recipients?.length && <details className="email-message-node-recipients nodrag nopan">
        <summary>{data.recipientLabel}</summary>
        <div className="email-message-recipient-list">{data.recipients.map(p =>
          <button key={p.email} type="button" onClick={event => {
            event.currentTarget.closest("details")?.removeAttribute("open"); p.activate();
          }}><strong>{p.label}</strong><small>{p.detail}</small></button>,
        )}</div>
      </details>}
    </div>
    <Handle type="source" position={Position.Bottom} />
    <Handle type="source" position={Position.Right} id="summary" />
  </>;
}
function DateGuide({ data }: NodeProps<Node<Data>>) {
  return <div className={`email-graph-date-guide ${data.untimed ? "is-untimed" : ""}`}>
    <span>{data.label}</span>
  </div>;
}
function SummaryNode({ data }: NodeProps<Node<Data>>) {
  return <>
    <Handle type="target" position={Position.Left} id="sources" />
    <button type="button" className="email-graph-callout nodrag nopan" aria-pressed={data.selected}
      aria-label={data.summaryLabel}
      onClick={data.activate}>
      <span className="email-graph-callout-heading">{data.detail}</span>
      <span className="email-graph-callout-date">{data.label}</span>
      {data.actions?.map(action => <span className="email-graph-callout-action" key={action.id}>
        <strong>{action.sender}</strong>
        <span>{action.summary ? action.text : <q>{action.text}</q>}</span>
      </span>)}
      <span className="email-graph-callout-sources"><Link2 size={14} aria-hidden="true" />{data.sourceLabel}</span>
    </button>
  </>;
}
const nodeTypes = { conversation: ConversationNode, dateGuide: DateGuide, summary: SummaryNode };
const motionDuration = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 200;
export default function EmailConversationGraph({ messages, selected, opened, highlighted, onSelect, onFullScreen, fullScreen, languageMode, designatedLanguage }: {
  messages: EmailConversationMessage[];
  selected: string;
  opened: string;
  highlighted: string[];
  languageMode?: "product" | "source" | "designated";
  designatedLanguage?: string;
  onSelect: (id: string, related?: string[], status?: string) => void;
  onFullScreen: () => void;
  fullScreen: boolean;
}) {
  const t = useTranslations("emailConversation"), locale = useLocale();
  const [activeSummary, setActiveSummary] = useState<string | null>(null);
  if (useInputsChanged(selected, highlighted)) { setActiveSummary(null); }
  const lastQuote = useRef<string | undefined>(undefined);
  const flow = useRef<ReactFlowInstance<Node<Data>, Edge> | null>(null);
  const format = useMemo(() => new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }), [locale]);
  const dayFormat = useMemo(() => new Intl.DateTimeFormat(locale, { dateStyle: "medium" }), [locale]);
  const timezone = format.resolvedOptions().timeZone;
  const participant = useMemo(() => graphParticipantLabel(messages), [messages]);
  const graph = useMemo(() => {
    const stored = messages.filter(m => m.source === "stored");
    const layout = temporalConversationGraph(messages, selected, opened, highlighted);
    const latest = stored.filter(m => Number.isFinite(Date.parse(m.occurredAt)))
      .sort((a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt)).at(-1)?.id;
    const nodes: Node<Data>[] = layout.entries.flatMap(entry => {
      const m = entry.message;
      if (!m) return [];
      const p = conversationParent(m, stored);
      const missing = !!(m.inReplyTo || m.references?.length) && !p && !m.hasQuotedReply;
      const time = entry.time !== undefined ? format.format(entry.time)
        : m.dateLabel ? `${m.dateLabel} · ${t("unknownTimezone")}` : t("unknownDate");
      const to = emailPeople(m.toEmails), cc = emailPeople(m.ccEmails ?? []).filter(p => !to.some(q => q.email === p.email));
      const people = [...to.map(p => ({ ...p, role: t("to") })), ...cc.map(p => ({ ...p, role: "Cc" }))];
      const recipient = people[0];
      return [{
        id: m.id, type: "conversation", position: { x: entry.x, y: entry.y },
        className: highlighted.includes(m.id) ? "email-graph-related" : undefined,
        data: {
          messageId: m.id, time: entry.time,
          label: participant(m.fromEmail, m.fromLabel) || t("unknownSender"),
          quoteLabel: m.source === "quoted" ? t(m.quotedForward ? "quotedForward" : "quotedOnly") : undefined,
          detail: m.source === "quoted" ? time : [m.relatedTopic && !p ? t("relatedThread") : missing ? t("missingParent") : !m.messageHeaderId ? t("earliestAvailable") : p || m.hasQuotedReply ? (m.id === latest ? t("latestReply") : t("reply")) : t("original"), time, m.accountEmail].filter(Boolean).join(" · "),
          recipient: recipient ? participant(recipient.email, recipient.label)
            : t("unknownRecipient"),
          recipientDirection: t("to"),
          extraRecipients: Math.max(people.length - 1, 0),
          selected: m.id === selected, opened: m.id === opened,
          openedLabel: t("openedEmail"), readingLabel: t("readingEmail"),
          conflictLabel: entry.timestampConflict ? t("timestampConflict") : undefined,
          activate: () => onSelect(m.id),
          recipientLabel: `${t("to")} ${to.length}${cc.length ? ` · Cc ${cc.length}` : ""}`,
          recipients: people.map(person => {
            if (m.source === "quoted") return { ...person, detail: person.role, activate: () => onSelect(m.id) };
            const replies = conversationReplies(m, person.email, stored);
            return { ...person, detail: `${person.role} · ${replies.length ? t("replied", { count: replies.length }) : t("noReply")}`,
              activate: () => onSelect(replies[0]?.id ?? m.id, replies.map(r => r.id), replies.length ? "" : t("noReply")) };
          }),
        },
      }];
    });
    let previousDay = "";
    for (const guide of layout.guides) {
      const day = dayFormat.format(guide.time);
      if (day === previousDay) continue;
      previousDay = day;
      nodes.push({ id: `date:${guide.time}`, type: "dateGuide", position: { x: 0, y: guide.y },
        style: { width: layout.timedWidth, height: 24 }, selectable: false, focusable: false, zIndex: -1,
        data: { label: day, detail: "", selected: false, activate: () => {} } });
    }
    if (layout.untimedCount) nodes.push({ id: "untimed-guide", type: "dateGuide",
      position: { x: layout.untimedX - 16, y: 0 },
      style: { width: 312, height: layout.untimedCount * conversationGraphRowHeight + 32 }, selectable: false, focusable: false, zIndex: -1,
      data: { label: t("untimedMessages"), detail: "", selected: false, untimed: true, activate: () => {} } });
    const edges: Edge[] = layout.entries.filter(e => e.parent).map(e => ({
      id: `reply:${e.id}`, source: e.parent!, target: e.id,
      markerEnd: { type: MarkerType.ArrowClosed },
      ariaLabel: e.timestampConflict ? t("timestampConflict") : t("reply"),
      style: { stroke: e.timestampConflict ? "var(--amber, #a66a17)" : "var(--line-strong)" },
    }));
    const entriesById = new Map(layout.entries.map(entry => [entry.id, entry]));
    for (const { message, quoteHosts } of layout.entries) {
      if (!message) continue;
      const links = quoteHosts
        ? quoteHosts.map(target => ({ source: message.id, target }))
        : (message.quotedMessageIds ?? []).map(source => ({ source, target: message.id }));
      for (const link of links) {
        const target = entriesById.get(link.target);
        if (!entriesById.has(link.source) || !target || target.parent === link.source) continue;
        edges.push({ ...link, id: `quote:${link.source}:${link.target}`, label: t("graphQuotedIn"), ariaLabel: t("graphQuotedIn"),
          style: { stroke: "var(--line-strong)", strokeDasharray: "2 4" } });
      }
    }
    const primaryEntries = layout.entries.filter(e => e.message?.source === "stored" && !e.message.relatedTopic);
    for (const entry of layout.entries) {
      if (!entry.message?.relatedTopic || entry.parent) continue;
      const preceding = [...primaryEntries].reverse().find(p => (p.time ?? -Infinity) <= (entry.time ?? Infinity));
      const bridgeSource = preceding ?? primaryEntries.at(-1);
      if (bridgeSource && bridgeSource.id !== entry.id) {
        edges.push({
          id: `topic:${bridgeSource.id}:${entry.id}`,
          source: bridgeSource.id,
          target: entry.id,
          label: t("relatedThread"),
          ariaLabel: t("relatedThread"),
          style: { stroke: "var(--primary, var(--line-strong))", strokeDasharray: "6 4" },
        });
      }
    }
    // Group eligible captions using verified links between their sources.
    const story = conversationStory(layout.entries, edges, { locale, languageMode, designatedLanguage });
    const calloutX = Math.max(layout.timedWidth, ...layout.entries.map(entry => entry.x + 312)) + 72;
    let calloutBottom = 0;
    const summarySources = new Map<string, string[]>();
    for (const group of story) {
      const first = group[0], last = group.at(-1)!;
      const id = `summary:${first.message.id}`;
      const sourceIds = group.map(({ message }) => message.id);
      summarySources.set(id, sourceIds);
      const label = first.time === undefined ? first.message.dateLabel || t("unknownDate")
        : dayFormat.formatRange(first.time, last.time ?? first.time);
      const actions = group.map(({ message, caption }) => ({ id: message.id,
        sender: participant(message.fromEmail, message.fromLabel) || t("unknownSender"),
        ...caption }));
      const y = Math.max(entriesById.get(first.message.id)!.y, calloutBottom);
      // Conservative line budget (including full-width CJK) prevents callout overlap.
      calloutBottom = y + 120 + actions.reduce((height, action) => height + 32 +
        Math.ceil(action.sender.length / 20) * 21 + Math.ceil(action.text.length / 20) * 21, 0);
      nodes.push({ id, type: "summary", position: { x: calloutX, y },
        selectable: false, style: { pointerEvents: "all" },
        data: { label, detail: t("graphStory"), selected: activeSummary === id,
          actions,
          summaryLabel: t("graphSummaryHighlight", { count: sourceIds.length, date: label }),
          sourceLabel: t("graphSummarySources", { count: sourceIds.length }), activate: () => {
            setActiveSummary(id);
          } } });
      for (const source of sourceIds) edges.push({ id: `summary-link:${id}:${source}`,
        source, sourceHandle: "summary", target: id, targetHandle: "sources", type: "smoothstep",
        ariaLabel: `${t("sourcePreview")}: ${actions.find(action => action.id === source)!.sender}`,
        className: "email-graph-summary-edge", style: {
          stroke: activeSummary === id ? "var(--green)" : "var(--line-strong)",
          strokeDasharray: "4 4", strokeWidth: activeSummary === id ? 2 : 1,
        } });
    }
    const activeSources = activeSummary ? summarySources.get(activeSummary) : undefined;
    if (activeSources) for (const node of nodes) {
      if (node.type === "conversation") node.className = activeSources.includes(node.id) ? "email-graph-related" : undefined;
    }
    const quotes = layout.entries.filter(e => e.quoteHosts).map(e => e.id);
    const dated = layout.entries.filter(e => e.message?.source === "stored" && e.time !== undefined);
    const initialSource = layout.entries.some(e => e.id === opened) ? opened : dated[0]?.id;
    const initialSummary = [...summarySources].find(([, ids]) => ids.includes(initialSource ?? ""))?.[0];
    const initialIds = [initialSource, initialSummary].filter((id): id is string => !!id);
    return { nodes, edges, initialIds, quotes, earliest: dated[0]?.id, hasSummaries: summarySources.size > 0 };
  }, [messages, participant, selected, opened, highlighted, activeSummary, t, format, dayFormat, onSelect, locale, languageMode, designatedLanguage]);
  useEffect(() => {
    if (!activeSummary) return;
    const sources = graph.edges.filter(edge => edge.target === activeSummary).map(edge => edge.source);
    if (!sources.length) return;
    // Wait until React Flow receives the highlighted nodes; fitting in the click
    // handler lets the render's initial fit options overwrite the queued request.
    // This does not open the reader, so the graph stays visible on mobile.
    void flow.current?.fitView({ nodes: [...sources, activeSummary].map(id => ({ id })),
      padding: 0.22, maxZoom: 1, duration: motionDuration() });
  }, [activeSummary, graph.edges]);
  const focus = (id: string | undefined) => {
    if (id) void flow.current?.fitView({ nodes: [{ id }], padding: 0.5, maxZoom: 1, duration: motionDuration() });
  };
  const fitAll = () => void flow.current?.fitView({
    nodes: graph.nodes, padding: 0.15, minZoom: 0.001, maxZoom: 1, duration: motionDuration(),
  });
  return <div className="email-conversation-graph" aria-label={t("graph")}>
    <header className="email-graph-header">
      <strong className="email-graph-time-heading">{t("timeDirection")}</strong>
      <div className="email-conversation-graph-toolbar">
        <button type="button" onClick={() => focus(opened)}>{t("openedEmail")}</button>
        <button type="button" disabled={!graph.earliest} onClick={() => focus(graph.earliest)}>{t("earliestAvailable")}</button>
        {graph.quotes.length > 0 && <button type="button" className="email-graph-icon-button" onClick={() => {
          const index = graph.quotes.findIndex(id => id === lastQuote.current);
          lastQuote.current = graph.quotes[(index + 1) % graph.quotes.length];
          focus(lastQuote.current);
        }}>
          <Quote size={15} aria-hidden="true" />{t("quotedHistoryCount", { count: graph.quotes.length })}
        </button>}
        <button type="button" className="email-graph-icon-button" onClick={fitAll}
          aria-label={t("fitAll")} title={t("fitAll")}>
          <Scan size={16} aria-hidden="true" /><span>{t("fitAll")}</span>
        </button>
        <button type="button" className="email-graph-icon-button" hidden={fullScreen} onClick={onFullScreen}
          aria-label={t("openFullscreen")} title={t("openFullscreen")}>
          <Expand size={16} aria-hidden="true" /><span>{t("openFullscreen")}</span>
        </button>
      </div>
      <small className="email-graph-timezone">{timezone}</small>
    </header>
    <div className="email-graph-content">
      <div className="email-graph-canvas">
        <ReactFlow nodes={graph.nodes} edges={graph.edges} nodeTypes={nodeTypes}
          nodesDraggable={false} nodesConnectable={false} autoPanOnNodeFocus={false} minZoom={0.001} maxZoom={1.5}
          fitView fitViewOptions={{ nodes: graph.initialIds.map(id => ({ id })), padding: 0.3, minZoom: 0.2, maxZoom: 1 }}
          onInit={instance => { flow.current = instance; }}>
          <Background /><Controls showInteractive={false} showFitView={false} />
        </ReactFlow>
      </div>
    </div>
    <p className="email-conversation-graph-legend">{t("temporalGraphLegend")}{graph.hasSummaries && ` ${t("graphSummaryLegend")}`}</p>
  </div>;
}
