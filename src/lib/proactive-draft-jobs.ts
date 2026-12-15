export type ProactiveDraftJobStatus = "queued" | "running" | "succeeded" | "failed" | "source_changed";
export type ProactiveDraftJob = {
 subject?: string; id: string; eventId: string; messageId: string; status: ProactiveDraftJobStatus;
 draftId?: string; error?: string; createdAt: string; updatedAt: string;
};
export type ProactiveDraftResult = { job?: ProactiveDraftJob; draftId?: string };
