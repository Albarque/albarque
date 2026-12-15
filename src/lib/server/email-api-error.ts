import { mailAccountError } from "./mail-accounts";
import { EmailServiceConfigError, DraftingUnavailableError } from "./email-config";
import { EmailLabelConflictError, EmailTriageConflictError } from "./email-triage-types";
import { EmailServiceNotFoundError, EmailServiceConflictError, GmailMirrorFailedError, EmailServiceDeliveryError } from "./email-service-types";
export function emailApiErrorResponse(error: unknown) {
  const accountError=mailAccountError(error);if(accountError)return accountError;
  if (error instanceof EmailServiceConfigError) {
    return {
      status: 503,
      body: {
        setupRequired: true,
        error: error.message
      }
    };
  }

  if (error instanceof DraftingUnavailableError) {
    return {
      status: 503,
      body: {
        setupRequired: false,
        retryable: true,
        error: error.message
      }
    };
  }

  if (error instanceof EmailServiceNotFoundError) {
    return {
      status: 404,
      body: {
        error: error.message
      }
    };
  }

  if (error instanceof GmailMirrorFailedError) {
    return {
      status: 502,
      body: {
        error: error.message,
        code: "GMAIL_SYNC_FAILED"
      }
    };
  }

  if (error instanceof EmailTriageConflictError || error instanceof EmailLabelConflictError) {
    return {
      status: 409,
      body: {
        error: error.message,
        code: error instanceof EmailTriageConflictError ? "TRIAGE_RULE_CONFLICT" : "EMAIL_LABEL_CONFLICT"
      }
    };
  }

  if (error instanceof EmailServiceConflictError) {
    return {
      status: 409,
      body: {
        error: error.message
      }
    };
  }

  if (error instanceof EmailServiceDeliveryError) {
    return {
      status: 503,
      body: {
        setupRequired: false,
        retryable: error.retryable,
        error: error.message
      }
    };
  }

  console.error("[email-service] unexpected error:", error instanceof Error ? error.message : error);
  return {
    status: 500,
    body: {
      error: "Request failed."
    }
  };
}
