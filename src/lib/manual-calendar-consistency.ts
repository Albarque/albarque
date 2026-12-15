export type AnalysisOccurrence = {
  id: string; version: string; title: string; startsAt: string; endsAt?: string; allDay: boolean;
  location: string; notes: string; displayColor?: string; displayColorName?: string; privateLabelId?: string; colorId?: string; manualColor?: boolean; reminders?: unknown;
  sourceLink?: string; htmlLink?: string; eventType?: string; seriesId?: string; originalStart?: string;
  organizer?: string; declined?: boolean; transparent?: boolean; tentative?: boolean;
  mirrorOf?: string; externalId?: string; externalVersion?: string; etag?: string; canEdit?: boolean; canEditColor?: boolean; canDelete?: boolean;
};
export type CalendarComparison = {
  kind?: "color";
  key: string; events: AnalysisOccurrence[]; retainedId: string;
  fields: Array<{ field: "time" | "location" | "notes" | "color" | "reminders"; values: Array<{ id: string; value: string }>; uncertain?: boolean }>;
  preserveNotes: string; warnings: string[]; suggestedCategory?: string; suggestedColorId?: string;
  schemeVersion: string | null; manualColor: boolean;
  matchedKeyword?: string;
  suggestedColor?: string; suggestedColorName?: string; suggestedGoogleLabelId?: string;
};
