import { redirect } from "next/navigation";
export default function EmailRulesSettingsPage(): never {
  redirect("/settings/email/categories" as never);
}
