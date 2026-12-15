import { createDefaultEmailConnector, EMAIL_CONNECTOR_PROVIDERS, isEmailConnectorProvider } from "./email-connector-defaults";
import type { ConnectorStatus, EmailConnectorSetupStatus, EmailProvider, EmailRouteSummary, Workspace } from "./types";
type EmailConnectorWorkspaceState = {
  provider: EmailProvider;
  fromEmail?: string;
  authMethod?: "smtp" | "oauth";
  status?: EmailConnectorSetupStatus;
};
export type EmailWorkspaceState = {
  route?: EmailRouteSummary;
  connectors: EmailConnectorWorkspaceState[];
};
/**
 * Applies the operational email connection state to a workspace snapshot.
 *
 * `email_connectors` is authoritative for Gmail and Outlook. The generic
 * `connectors` table still provides the rest of the workspace integrations,
 * but must not override an email provider's credential state.
 */
export function workspaceWithEmailConnectionState(
  workspace: Workspace,
  settings: EmailWorkspaceState
): Workspace {
  const existingByKind = new Map(workspace.connectors.map((connector) => [connector.kind, connector]));
  const settingsByProvider = new Map(settings.connectors.map((connector) => [connector.provider, connector]));
  const emailConnectors = EMAIL_CONNECTOR_PROVIDERS.map((provider) => {
    const fallback = createDefaultEmailConnector(provider);
    const existing = existingByKind.get(provider);
    const configured = settingsByProvider.get(provider);

    return {
      ...fallback,
      ...existing,
      label: fallback.label,
      description: fallback.description,
      status: connectorStatusFromEmailSetup(configured?.status),
      email: configured?.fromEmail ?? existing?.email,
      emailAuthMethod: configured?.authMethod ?? existing?.emailAuthMethod
    };
  });
  // Albarque connects mail accounts only; older workspaces may still hold the
  // Instagram and TikTok placeholders, which are dropped here.
  const otherConnectors = workspace.connectors.filter((connector) => !isEmailConnectorProvider(connector.kind) && !isRetiredConnectorKind(connector.kind));

  return {
    ...workspace,
    emailRoute: settings.route ?? workspace.emailRoute,
    connectors: [...emailConnectors, ...otherConnectors]
  };
}
function isRetiredConnectorKind(kind: string) {
  return kind === "instagram" || kind === "tiktok";
}
function connectorStatusFromEmailSetup(status?: EmailConnectorSetupStatus): ConnectorStatus {
  if (status === "configured") return "connected";
  if (status === "verification_failed" || status === "complaint_received") return "needs_review";
  return "not_connected";
}
