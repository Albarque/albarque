const confirmation = /^(?:your tickets? (?:for|to)\s+|(?:ticket|booking|reservation) confirmation\s*[:–-]\s*)/i;
export function isTicketConfirmation(subject: string) {
  return confirmation.test(subject.normalize("NFKC").trim());
}
export type TicketCalendarSuggestion = { title: string; startsAt: string; location: string; timeZone: string };
