import type { Route } from "next";
export const nestedBackDestinations = {
  settingsEmail: {
    label: "Back to Connectors",
    href: "/settings/connectors" as Route
  },
  settingsCalendar: {
    label: "Back to Connectors",
    href: "/settings/connectors" as Route
  },
  categoryManagerList: {
    label: "Back to Categories & Rules"
  },
  categoryManagerCategory: {
    label: "Back to category"
  },
  categoryManagerProposal: {
    label: "Back to proposed rule"
  },
  inboxMessage: {
    label: "Back to Inbox"
  },
  mailboxSentMessage: {
    label: "Back to Sent"
  },
  inboxRefine: {
    label: "Back to Inbox"
  },
  proposalSourceEmail: {
    label: "Back to proposal review"
  }
} as const;
export type NestedBackDestination = keyof typeof nestedBackDestinations;
export function nestedBack(destination: NestedBackDestination) {
  return nestedBackDestinations[destination];
}
export function nestedBackHref(destination: NestedBackDestination): Route {
  const target = nestedBack(destination);
  if (!("href" in target)) {
    throw new Error("Nested Back destination " + destination + " does not declare a route parent.");
  }
  return target.href;
}
