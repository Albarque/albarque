"use client";
import { useTranslations } from "next-intl";
export function ContextHelp({ topic }: { topic: "account" | "affiliations" | "plan" | "runtime" | "danger" | "usage" | "feedback" }) {
  const t = useTranslations("contextHelp");
  return <p className="om-hint">{t(topic)}</p>;
}
