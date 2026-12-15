import { NextRequest, NextResponse } from "next/server";
import { createSupabaseAdmin } from "@/lib/server/supabase-admin";
import { TASK_CATEGORY_DEFAULTS, isDefaultTaskCategoryKey } from "@/lib/task-categories";
import { withRouteAuth } from "@/lib/server/route-envelope";
type SavedCategory = {
  key: string;
  label: string;
  google_color_id: string | null;
  color_hex: string;
  sort_order: number;
};
export const GET = withRouteAuth(async (user) => {
  const { data, error } = await createSupabaseAdmin()
    .from("workspace_task_categories")
    .select("key,label,google_color_id,color_hex,sort_order")
    .eq("user_id", user.id)
    .order("sort_order");
  if (error) throw new Error(error.message);
  const savedByKey = new Map(((data ?? []) as unknown as SavedCategory[]).map((item) => [item.key, item]));
  // Only the seven defaults exist; saved rows override label and Google color.
  const categories = TASK_CATEGORY_DEFAULTS.map((preset, sortOrder) => {
    const saved = savedByKey.get(preset.key);
    return saved
      ? { key: saved.key, label: saved.label, googleColorId: saved.google_color_id, colorHex: saved.color_hex, sortOrder }
      : { ...preset, sortOrder };
  });
  return NextResponse.json({ categories });
});
export const PUT = withRouteAuth(async (user, request: NextRequest) => {
  const body = await request.json() as { key?: string; label?: string; googleColorId?: string; colorHex?: string };
  if (!body.key || !isDefaultTaskCategoryKey(body.key)) {
    return NextResponse.json({ error: "Unknown task category." }, { status: 400 });
  }
  const label = body.label?.trim();
  if (!label || !/^#[0-9a-f]{6}$/i.test(body.colorHex ?? "")) {
    return NextResponse.json({ error: "Invalid category." }, { status: 400 });
  }
  const sortOrder = TASK_CATEGORY_DEFAULTS.findIndex((item) => item.key === body.key);
  const { error } = await createSupabaseAdmin()
    .from("workspace_task_categories")
    .upsert({
      user_id: user.id,
      key: body.key,
      label,
      google_color_id: body.googleColorId ?? null,
      color_hex: body.colorHex,
      sort_order: sortOrder,
      updated_at: new Date().toISOString()
    }, { onConflict: "user_id,key" });
  if (error) throw new Error(error.message);
  return NextResponse.json({ ok: true });
});
