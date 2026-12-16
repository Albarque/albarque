"use client";
import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { CheckCircle2, ClipboardPaste, ImagePlus, LoaderCircle, Send, Trash2, UploadCloud } from "lucide-react";
import { PRODUCT_FEEDBACK_MAX_IMAGES, PRODUCT_FEEDBACK_MAX_MESSAGE_LENGTH, isAcceptedProductFeedbackImage, productFeedbackImageError, type ProductFeedbackCategory } from "@/lib/product-feedback";
type PendingImage = { id: string; file: File; preview: string };
export function ProductFeedbackForm() {
  const t = useTranslations("route.feedback.form");
  const tCategories = useTranslations("route.feedback.formCategories");
  const tValidation = useTranslations("route.feedback.formValidation");
  const [category, setCategory] = useState<ProductFeedbackCategory>("suggestion");
  const [message, setMessage] = useState("");
  const [images, setImages] = useState<PendingImage[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [progress, setProgress] = useState<number | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const imagesRef = useRef<PendingImage[]>([]);

  useEffect(() => { imagesRef.current = images; }, [images]);
  useEffect(() => () => imagesRef.current.forEach((image) => URL.revokeObjectURL(image.preview)), []);

  function addImages(files: File[]) {
    setError(""); setNotice("");
    const available = PRODUCT_FEEDBACK_MAX_IMAGES - images.length;
    if (files.length > available) {
      setError(tValidation("maxImages", { count: PRODUCT_FEEDBACK_MAX_IMAGES }));
      files = files.slice(0, Math.max(0, available));
    }
    const accepted: PendingImage[] = [];
    for (const file of files) {
      const imageError = productFeedbackImageError(file);
      if (imageError || !isAcceptedProductFeedbackImage(file)) {
        setError(imageError ?? tValidation("imageUnsupported"));
        continue;
      }
      accepted.push({ id: crypto.randomUUID(), file, preview: URL.createObjectURL(file) });
    }
    if (accepted.length) setImages((current) => [...current, ...accepted]);
  }

  function removeImage(id: string) {
    setImages((current) => {
      const removed = current.find((image) => image.id === id);
      if (removed) URL.revokeObjectURL(removed.preview);
      return current.filter((image) => image.id !== id);
    });
  }

  function handlePaste(event: React.ClipboardEvent<HTMLTextAreaElement>) {
    const files = Array.from(event.clipboardData.files).filter((file) => file.type.startsWith("image/"));
    if (!files.length) return;
    event.preventDefault();
    addImages(files);
  }

  function handleDrop(event: React.DragEvent<HTMLDivElement>) {
    event.preventDefault();
    addImages(Array.from(event.dataTransfer.files));
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = message.trim();
    if (!trimmed) { setError(tValidation("messageRequired")); return; }
    if (trimmed.length > PRODUCT_FEEDBACK_MAX_MESSAGE_LENGTH) { setError(tValidation("messageTooLong", { max: PRODUCT_FEEDBACK_MAX_MESSAGE_LENGTH })); return; }
    setError(""); setNotice(""); setProgress(0);
    const form = new FormData();
    form.set("category", category); form.set("message", trimmed);
    form.set("clientContext", JSON.stringify({ path: window.location.pathname, viewport: `${window.innerWidth}x${window.innerHeight}` }));
    images.forEach((image) => form.append("images", image.file));
    const request = new XMLHttpRequest();
    request.open("POST", "/api/feedback");
    request.responseType = "json";
    request.upload.onprogress = (progressEvent) => {
      if (progressEvent.lengthComputable) setProgress(Math.round((progressEvent.loaded / progressEvent.total) * 100));
    };
    request.onload = () => {
      setProgress(null);
      if (request.status >= 200 && request.status < 300) {
        images.forEach((image) => URL.revokeObjectURL(image.preview));
        setImages([]); setMessage(""); setNotice(t("sent"));
        return;
      }
      setError(request.response?.error || t("sendError"));
    };
    request.onerror = () => { setProgress(null); setError(t("offlineError")); };
    request.send(form);
  }

  const busy = progress !== null;
  return <div className="om-main-scroll"><div className="om-product-feedback-page">
    <header className="om-product-feedback-header">
      <div><span className="om-main-header-eyebrow">{t("eyebrow")}</span><h1>{t("title")}</h1>
        <p>{t("description")}</p></div>
      <div className="om-feedback-signal" aria-hidden="true"><span /><span /><span /></div>
    </header>
    <form className="om-product-feedback-form" onSubmit={submit}>
      <fieldset disabled={busy}><legend>{t("categoryLegend")}</legend><div className="om-feedback-category-grid">
        {(["suggestion", "bug", "other"] as const).map((value) => (
          <label className={category === value ? "active" : ""} key={value}>
            <input type="radio" name="category" value={value} checked={category === value} onChange={() => setCategory(value)} />
            <strong>{tCategories(`${value}.label`)}</strong><span>{tCategories(`${value}.help`)}</span>
          </label>
        ))}
      </div></fieldset>
      <label className="om-feedback-message-label">{t("messageLabel")}
        <textarea value={message} maxLength={PRODUCT_FEEDBACK_MAX_MESSAGE_LENGTH} onPaste={handlePaste} onChange={(event) => setMessage(event.target.value)} placeholder={t("messagePlaceholder")} rows={8} />
        <span>{t("characterCount", { current: message.length.toLocaleString(), max: PRODUCT_FEEDBACK_MAX_MESSAGE_LENGTH.toLocaleString() })}</span>
      </label>
      <div className="om-feedback-upload" onDragOver={(event) => event.preventDefault()} onDrop={handleDrop}>
        <div><ImagePlus size={20} /><strong>{t("uploadTitle")}</strong><p>{t("uploadHelp", { count: PRODUCT_FEEDBACK_MAX_IMAGES })}</p></div>
        <input ref={inputRef} type="file" accept="image/png,image/jpeg,image/webp" multiple hidden onChange={(event) => { addImages(Array.from(event.target.files ?? [])); event.currentTarget.value = ""; }} />
        <button type="button" className="om-button om-button-secondary" disabled={busy || images.length >= PRODUCT_FEEDBACK_MAX_IMAGES} onClick={() => inputRef.current?.click()}><UploadCloud size={16} /> {t("browseImages")}</button>
        <span className="om-feedback-paste-tip"><ClipboardPaste size={14} /> {t("pasteTip")}</span>
      </div>
      {images.length ? <div className="om-feedback-image-grid" aria-label={t("attachedScreenshots")}>
        {images.map((image) => <figure key={image.id}><Image unoptimized width={180} height={116} src={image.preview} alt={image.file.name || t("defaultScreenshotName")} /><figcaption>{image.file.name || t("defaultScreenshotName")}<button type="button" onClick={() => removeImage(image.id)} disabled={busy} aria-label={t("removeScreenshot", { name: image.file.name || t("defaultScreenshotName") })}><Trash2 size={15} /></button></figcaption></figure>)}
      </div> : null}
      {error ? <div className="om-banner om-banner-error" role="alert">{error}</div> : null}
      {notice ? <div className="om-banner om-banner-info" role="status"><CheckCircle2 size={16} /> {notice}</div> : null}
      <footer><p>{t("privacyNotice")}</p><button className="om-button om-button-primary" type="submit" disabled={busy}>{busy ? <LoaderCircle className="om-spin" size={16} /> : <Send size={16} />}{busy ? (progress ? t("sendingProgress", { percent: progress }) : t("sending")) : t("sendButton")}</button></footer>
    </form>
  </div></div>;
}
