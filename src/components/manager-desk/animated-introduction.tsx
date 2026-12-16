"use client";
import { useBrowserState } from "@/lib/use-render-inputs";
import { useLayoutEffect, useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { guideProgressKey, isGuideMessage, validGuideStep } from "../product-guide/protocol";
/** Host owns account persistence; the isolated frame only owns disposable examples. */
export function AnimatedIntroduction(props: {
  assistantName: string;
  userId: string;
  onFinish: (status: "completed" | "skipped") => Promise<void>;
}) {
  return <GuideSession key={props.userId} {...props} />;
}

function GuideSession({ assistantName, userId, onFinish }: Parameters<typeof AnimatedIntroduction>[0]) {
  const locale = useLocale(), t = useTranslations("interactiveGuide");
  const frame = useRef<HTMLIFrameElement>(null);
  const [session] = useBrowserState("", () => crypto.randomUUID());
  const [initialStep] = useBrowserState(0, () => {
    try {
      const saved = Number(localStorage.getItem(guideProgressKey(userId)));
      return validGuideStep(saved) ? saved : 0;
    } catch { return 0; }
  });
  const [ready, setReady] = useState(false), [saving, setSaving] = useState(false), [failed, setFailed] = useState(false);
  const [outcome, setOutcome] = useState<"completed" | "skipped">("skipped");
  const busy = useRef(false);
  const onFinishRef = useRef(onFinish);
  useLayoutEffect(() => { onFinishRef.current = onFinish; });
  async function finish(status: "completed" | "skipped") {
    if (busy.current) return;
    busy.current = true; setOutcome(status); setSaving(true); setFailed(false);
    try {
      await onFinishRef.current(status);
      try { localStorage.removeItem(guideProgressKey(userId)); } catch { /* Account outcome is already saved. */ }
    } catch { setFailed(true); }
    finally { busy.current = false; setSaving(false); }
  }
  const finishRef = useRef(finish);
  useLayoutEffect(() => { finishRef.current = finish; });
  useEffect(() => {
    function receive(event: MessageEvent) {
      if (event.source !== frame.current?.contentWindow || event.origin !== location.origin || !isGuideMessage(event.data) || event.data.session !== session) return;
      const data = event.data;
      if (data.kind === "ready") setReady(true);
      if (data.kind === "step") { try { localStorage.setItem(guideProgressKey(userId), String(data.step)); } catch { /* Optional device continuity. */ } }
      if (data.kind === "finish") void finishRef.current(data.status);
    }
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, [session, userId]);
  useEffect(() => { frame.current?.focus(); }, [ready]);
  const params = new URLSearchParams({ session, name: assistantName, step: String(initialStep) });
  return <main className="product-guide-host" aria-label={t("title")}>
    <header className="product-guide-host-bar"><strong>{t("title")}</strong><span>{t("examples")}</span>
      <button type="button" className="secondary-button" disabled={saving} onClick={() => void finish("skipped")}>{t(saving ? "saving" : "skip")}</button>
    </header>
    {!ready && <p className="product-guide-loading" role="status">{t("loading")}</p>}
    {session && <iframe ref={frame} title={t("frame", { name: assistantName })} src={`/${locale}/product-guide?${params}`} sandbox="allow-scripts allow-same-origin allow-forms" referrerPolicy="no-referrer" />}
    {failed && <div className="product-guide-save-error" role="alert"><p>{t("saveFailed")}</p><button type="button" className="connect-button" onClick={() => void finish(outcome)}>{t("retry")}</button></div>}
  </main>;
}
