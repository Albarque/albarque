"use client";
import dynamic from "next/dynamic";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { useClientPathname } from "@/lib/client-navigation";
import { useTodayProjectionActivation } from "../today/today-projection-context";
import { PrimarySurfaceLoading } from "./PrimarySurfaceLoading";
import { WorkspaceContentBoundary } from "./WorkspaceContentBoundary";
import { loadCalendarRouteSurface, loadChatRouteSurface, loadInboxRouteSurface, loadProjectsSurface, loadReviewRouteSurface, loadTodayRouteSurface, loadWorkspaceRouteSurfaces } from "./primary-surface-loaders";
type PrimarySurface =
  | "manager"
  | "today"
  | "updates"
  | "inbox"
  | "projects"
  | "mailing-lists"
  | "proposals"
  | "calendar"
  | "work"
  | "relationships"
  | "knowledge";
const ChatSurface = dynamic(() => loadChatRouteSurface().then((module) => module.ChatRouteSurface), { loading: PrimarySurfaceLoading });
const TodaySurface = dynamic(() => loadTodayRouteSurface().then((module) => module.GlobalTodaySurface), { loading: PrimarySurfaceLoading });
const UpdatesSurface = dynamic(() => loadChatRouteSurface().then((module) => module.UpdatesRouteSurface), { loading: PrimarySurfaceLoading });
const InboxSurface = dynamic(() => loadInboxRouteSurface().then((module) => module.InboxRouteSurface), { loading: PrimarySurfaceLoading });
const ProjectsSurface = dynamic(() => loadProjectsSurface().then(module => module.ProjectsSurface), { loading: PrimarySurfaceLoading });
const MailingListsSurface = dynamic(() => import("../email/MailingListsPage").then((module) => module.MailingListsPage), { loading: PrimarySurfaceLoading });
const ProposalsSurface = dynamic(() => loadReviewRouteSurface().then((module) => module.LegacyReviewRedirect), { loading: PrimarySurfaceLoading });
const WorkCompatibilitySurface = dynamic(() => import('./WorkCompatibilitySurface').then(m=>m.WorkCompatibilitySurface), { loading: PrimarySurfaceLoading });
const CalendarSurface = dynamic(() => loadCalendarRouteSurface().then(module => module.CalendarRouteSurface), { loading: PrimarySurfaceLoading });
const RelationshipsSurface = dynamic(() => loadWorkspaceRouteSurfaces().then((module) => module.RelationshipsRouteSurface), { loading: PrimarySurfaceLoading });
const KnowledgeSurface = dynamic(() => loadWorkspaceRouteSurfaces().then((module) => module.KnowledgeRouteSurface), { loading: PrimarySurfaceLoading });
function primarySurfaceForPath(pathname: string | null): PrimarySurface | null {
  if (pathname === "/calendar") return "calendar";
  switch (pathname) {
    case "/manager": return "manager";
    case "/today": return "today";
    case "/updates": return "updates";
    case "/inbox": return "inbox";
    case "/projects": return "projects";
    case "/inbox/mailing-lists": return "mailing-lists";
    case "/approvals":
    case "/proposals":
    case "/review": return "proposals";
    case "/work":
    case "/opportunities": return "work";
    case "/relationships": return "relationships";
    case "/knowledge": return "knowledge";
    default:
      return pathname?.startsWith("/relationships/") ? "relationships" : null;
  }
}
function renderPrimarySurface(surface: PrimarySurface, active: boolean, owner?: string) {
  switch (surface) {
    case "manager": return <ChatSurface active={active} />;
    case "today": return <TodaySurface active={active} />;
    case "updates": return <UpdatesSurface active={active} />;
    case "inbox": return <InboxSurface active={active} />;
    case "projects": return <ProjectsSurface active={active} owner={owner} />;
    case "mailing-lists": return active ? <MailingListsSurface /> : null;
    case "proposals": return <ProposalsSurface />;
    case "calendar": return <CalendarSurface />;
    case "work": return <WorkCompatibilitySurface active={active} />;
    case "relationships": return <RelationshipsSurface />;
    case "knowledge": return <KnowledgeSurface />;
  }
}
export function PrimarySurfaceHost({ children, owner }: { children: ReactNode; owner?: string }) {
  const frameworkPathname = usePathname();
  const pathname = useClientPathname(frameworkPathname);
  const activeSurface = primarySurfaceForPath(pathname);
  // The Today projection feeds the nav badge on every primary surface, whether or not Today has been opened.
  useTodayProjectionActivation(activeSurface ? activeSurface === "today" : null);
  const [visitedSurfaces, setVisitedSurfaces] = useState<PrimarySurface[]>(() => activeSurface ? [activeSurface] : []);

  useEffect(() => {
    if (!activeSurface) return;
    setVisitedSurfaces((current) => current.includes(activeSurface) ? current : [...current, activeSurface]);
  }, [activeSurface]);

  const renderedSurfaces = useMemo(() => {
    if (!activeSurface || visitedSurfaces.includes(activeSurface)) return visitedSurfaces;
    return [...visitedSurfaces, activeSurface];
  }, [activeSurface, visitedSurfaces]);

  if (!activeSurface) return children;

  return renderedSurfaces.map((surface) => (
    <section
      aria-hidden={surface === activeSurface ? undefined : true}
      className="om-primary-surface"
      data-primary-surface={surface}
      hidden={surface !== activeSurface}
      key={surface}
    >
      {surface === "knowledge"
        ? <WorkspaceContentBoundary>{renderPrimarySurface(surface, surface === activeSurface, owner)}</WorkspaceContentBoundary>
        : renderPrimarySurface(surface, surface === activeSurface, owner)}
    </section>
  ));
}
