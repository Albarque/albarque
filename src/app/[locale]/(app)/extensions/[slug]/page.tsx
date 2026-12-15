import { ExtensionPage } from "@/components/extensions/ExtensionPage";
export default async function Extension({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return <ExtensionPage slug={decodeURIComponent(slug)} />;
}
