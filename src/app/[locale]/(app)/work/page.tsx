import { redirect } from "next/navigation";
import { retiredWorkDestination } from "@/lib/retired-work-routes";
export default async function WorkPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const values = await searchParams,
    params = new URLSearchParams();
  for (const [key, value] of Object.entries(values))
    if (typeof value === "string") params.set(key, value);
  redirect(retiredWorkDestination(params.toString()) as never);
}
