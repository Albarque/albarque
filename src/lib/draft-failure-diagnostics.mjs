const ERROR_SUMMARIES = new Map([
  ["AbortError", "The operation was canceled."],
  ["DraftingUnavailableError", "The drafting service was unavailable."],
  ["EmailServiceConfigError", "The email service configuration prevented the operation."],
  ["EmailServiceConflictError", "The draft or email was in an incompatible state."],
  ["EmailServiceDeliveryError", "Email delivery could not be completed or confirmed."],
  ["EmailServiceNotFoundError", "The requested draft or email was unavailable."],
  ["Error", "The draft operation failed."],
  ["RuntimeError", "The drafting runtime failed."],
  ["TimeoutError", "The operation timed out."],
  ["TypeError", "The draft operation failed."],
  ["UnknownError", "The draft operation failed."]
]);

const UUID = /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i;

export const DRAFT_FAILURE_COLUMNS = "id,user_id,draft_id,message_id,stage,error_class,request_id,connector_id,created_at";

export function draftFailureDetails(value) {
  const errorClass = ERROR_SUMMARIES.has(value) ? value : "UnknownError";
  return { errorClass, errorMessage: ERROR_SUMMARIES.get(errorClass) };
}

export function draftFailureRequestId(value) {
  return typeof value === "string" && UUID.test(value) ? value : null;
}
