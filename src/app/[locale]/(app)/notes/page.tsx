import { redirect } from "next/navigation";
export default function NotesPage(): never {
  redirect("/knowledge?view=notes" as never);
}
