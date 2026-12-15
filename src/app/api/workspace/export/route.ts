import { NextResponse } from "next/server";
import { getWorkspaceForUser } from "@/lib/server/workspace-store";
import { createStoredZip } from "@/lib/server/zip";
import type { Workspace } from "@/lib/types";
import { isLegacyCanonicalRootTitle, isSingleAgentsTitle } from "@/lib/single-agents";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
export const GET = withRouteAuth(async (user) => {
  const workspace = await getWorkspaceForUser(user.id);
  const files = workspace.notes
    .filter((note) => (note.trustState === "approved" || isSingleAgentsTitle(note.title)) && !isLegacyCanonicalRootTitle(note.title))
    .map((note) => ({
      path: `notes/${note.folderPath}/${note.title.endsWith(".md") ? note.title : `${note.title}.md`}`,
      content: note.bodyMd
    }));

  files.push({
    path: "workspace-redacted.json",
    content: JSON.stringify(redactWorkspace(workspace), null, 2)
  });

  const zip = createStoredZip(files);
  return new NextResponse(zip, {
    status: 200,
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="albarque-workspace-${new Date().toISOString().slice(0, 10)}.zip"`
    }
  });
});
function redactWorkspace(workspace: Workspace) {
  return {
    ...workspace,
    emailRoute: workspace.emailRoute
      ? {
          ...workspace.emailRoute,
          verificationToken: "redacted"
        }
      : undefined,
    connectors: workspace.connectors.map((connector) => ({
      ...connector,
      metadata: undefined
    }))
  };
}
