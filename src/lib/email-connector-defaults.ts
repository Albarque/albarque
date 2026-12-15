import type { Connector, ConnectorStatus, EmailProvider } from "./types";
export const EMAIL_CONNECTOR_PROVIDERS = ["gmail", "outlook"] as const satisfies readonly EmailProvider[];
const EMAIL_CONNECTOR_DEFAULTS: Record<"gmail" | "outlook", Omit<Connector, "status">> = {
  gmail: {
    id: "connector-gmail",
    kind: "gmail",
    label: "Gmail",
    description: "Send and receive email through your Gmail account via Google sign-in.",
    enabledPermissions: ["email_summary", "note_creation"],
    availablePermissions: ["email_polling", "email_summary", "draft_replies", "note_creation"]
  },
  outlook: {
    id: "connector-outlook",
    kind: "outlook",
    label: "Outlook",
    description: "Send and receive email through your Outlook account via Microsoft sign-in.",
    enabledPermissions: ["email_summary", "note_creation"],
    availablePermissions: ["email_polling", "email_summary", "draft_replies", "note_creation"]
  }
};
export function createDefaultEmailConnector(
  provider: EmailProvider,
  status: ConnectorStatus = "not_connected"
): Connector {
  if(provider !== "gmail" && provider !== "outlook") throw new Error("Use account setup for this provider.");
  return {
    ...EMAIL_CONNECTOR_DEFAULTS[provider],
    status
  };
}
export function defaultEmailConnectors(): Connector[] {
  return EMAIL_CONNECTOR_PROVIDERS.map((provider) => createDefaultEmailConnector(provider));
}
export function isEmailConnectorProvider(value: string): value is EmailProvider {
  return (EMAIL_CONNECTOR_PROVIDERS as readonly string[]).includes(value);
}
