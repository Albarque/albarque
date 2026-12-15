"use client";
import { useProductTransport } from "@/lib/product-transport/context";
import { useTranslations } from "next-intl";
import { useState } from "react";
import type { FormEvent } from "react";
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
type RequestState = "idle" | "submitting" | "success" | "error";
export function LandingRequestAccessForm({ id }: { id: string }) {
  const { app } = useProductTransport();
  const t = useTranslations("landing.cta");
  const [email, setEmail] = useState("");
  const [state, setState] = useState<RequestState>("idle");
  const [errorMessage, setErrorMessage] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setState("submitting");
    setErrorMessage("");

    try {
      const response = await app.auth.requestAccess({ email });
      const payload = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
      };
      if (!response.ok || !payload.ok) {
        setErrorMessage(payload.error ?? t("error"));
        setState("error");
        return;
      }
      setState("success");
    } catch {
      setErrorMessage(t("error"));
      setState("error");
    }
  }

  if (state === "success") {
    return <p className="landing-success">{t("success")}</p>;
  }

  return (
    <form className="landing-cta-form" onSubmit={submit}>
      <label className="landing-cta-label" htmlFor={id}>
        {t("emailLabel")}
      </label>
      <div className="landing-cta-row">
        <input
          autoComplete="email"
          id={id}
          name="email"
          onChange={(event) => setEmail(event.target.value)}
          placeholder={t("emailPlaceholder")}
          type="email"
          value={email}
        />
        <button
          className="connect-button"
          disabled={state === "submitting" || !EMAIL_REGEX.test(email)}
          type="submit"
        >
          {state === "submitting" ? t("submitting") : t("submit")}
        </button>
      </div>
      {state === "error" && errorMessage ? <p className="landing-form-error">{errorMessage}</p> : null}
    </form>
  );
}
