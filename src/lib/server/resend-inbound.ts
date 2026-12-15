import { Resend } from "resend";
import { requireResendEnv } from "./email-config";
export function createResendClient() {
  return new Resend(requireResendEnv().apiKey);
}
