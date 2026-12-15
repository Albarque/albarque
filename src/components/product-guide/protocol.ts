export const GUIDE_CHANNEL = "albarque-product-guide-v1";
export const GUIDE_STEPS = 16;
export function validGuideStep(value: unknown): value is number {
  return Number.isInteger(value) && Number(value) >= 0 && Number(value) < GUIDE_STEPS;
}
export type GuideMessage = { channel: typeof GUIDE_CHANNEL; session: string } & (
  { kind: "ready" } | { kind: "step"; step: number } | { kind: "finish"; status: "completed" | "skipped" }
);
export function isGuideMessage(value: unknown): value is GuideMessage {
  if (!value || typeof value !== "object") return false;
  const data = value as Record<string, unknown>;
  return data.channel === GUIDE_CHANNEL && typeof data.session === "string" && (
    data.kind === "ready" || (data.kind === "step" && validGuideStep(data.step)) ||
    (data.kind === "finish" && (data.status === "completed" || data.status === "skipped")));
}
export const guideProgressKey = (owner: string) => "om-product-guide:v1:" + owner;
