import { ProductFeedbackForm } from "@/components/feedback/ProductFeedbackForm";
import { LocalFeedback } from "@/components/feedback/LocalFeedback";
import { isLocalMode } from "@/lib/local-user";
export default function FeedbackPage() {
  return isLocalMode() ? <LocalFeedback /> : <ProductFeedbackForm />;
}
