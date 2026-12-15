export const DRAFT_FAILURE_COLUMNS: "id,user_id,draft_id,message_id,stage,error_class,request_id,connector_id,created_at";
export function draftFailureDetails(value: unknown): { errorClass: string; errorMessage: string };
export function draftFailureRequestId(value: unknown): string | null;
