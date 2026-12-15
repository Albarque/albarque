import { type TicketCalendarSuggestion } from "@/lib/ticket-calendar";
/** allDay marks a tentative placeholder: the date is known, the time is not. */
export type CalendarGapSuggestion = TicketCalendarSuggestion & { endsAt?: string; allDay?: true };
