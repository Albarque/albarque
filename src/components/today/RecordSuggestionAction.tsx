"use client";

import { MoreHorizontal } from "lucide-react";
import dynamic from "next/dynamic";
import { useTranslations } from "next-intl";
import { useCallback, useState } from "react";
import { useProductTransport } from "@/lib/product-transport/context";
import type { DiscoveryRecordRef, DiscoveryTransport } from "@/lib/discovery";
import type { Workspace } from "@/lib/types";
import { useAiCapabilities } from "../manager-workspace/AiFeatureNotice";
import { useOptionalManagerWorkspace } from "../manager-workspace/ManagerWorkspaceProvider";
import { ActionMenu } from "../manager-workspace/inbox/action-menu";
import { discoveryFeedback } from "./discovery-feedback";
import { changeHiddenPreviews, useTodayState } from "./today-state";

const TodayDiscoveryTrial = dynamic(() => import("./TodayDiscoveryTrial").then(module => module.TodayDiscoveryTrial));

export function useRecordSuggestion(source: DiscoveryRecordRef["source"], id: string) {
  const manager = useOptionalManagerWorkspace();
  const { discovery } = useProductTransport();
  const t = useTranslations("todayDiscovery");
  const [record, setRecord] = useState<DiscoveryRecordRef>();
  const close = useCallback(() => setRecord(undefined), []);
  if (!discovery?.findRecords || !manager) return {};
  const action = {
    key: "record-suggestion",
    label: t("askForSuggestion", { name: manager.assistantName }),
    className: "om-button om-button-secondary",
    onSelect: () => setRecord({ source, id }),
  };
  const dialog = record?.id === id && <RecordSuggestionDialog key={manager.userId + ":" + id} api={discovery}
    owner={manager.userId} name={manager.assistantName} record={record} onClose={close} />;
  return { action, dialog };
}

function RecordSuggestionDialog({ api, owner, name, record, onClose }: {
  api: DiscoveryTransport; owner: string; name: string; record: DiscoveryRecordRef; onClose: () => void;
}) {
  const [today, changeToday] = useTodayState(owner);
  const ai = useAiCapabilities(owner, "chat");
  const manager = useOptionalManagerWorkspace();
  const { workspaceOps } = useProductTransport();
  return <TodayDiscoveryTrial api={api} name={name} initialRecord={record} aiReady={ai?.available === true}
    feedback={discoveryFeedback(today, changeToday)} hidden={today?.hiddenPreviews ?? []}
    onHide={(key, hidden) => changeToday(state => changeHiddenPreviews(state, key, hidden))}
    onReset={() => changeToday(state => ({ ...state, hiddenPreviews: [] }))}
    onSaved={() => { void workspaceOps.workspace.get<Workspace>().then(result => {
      if (result.workspace) manager?.updateWorkspaceState(() => result.workspace!);
    }).catch(() => undefined); }} onClose={onClose} />;
}

export function CalendarSuggestionAction({ id }: { id: string }) {
  const t = useTranslations("todayDiscovery");
  const { action, dialog } = useRecordSuggestion("calendar", id);
  if (!action) return null;
  return <>
    <ActionMenu iconOnly label={t("calendarActions")} icon={<MoreHorizontal size={16} aria-hidden="true" />}
      items={[action]} viewportAnchor="end" />
    {dialog}
  </>;
}
