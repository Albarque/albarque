"use client";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { mbtiTypes, normalizePersonalProfile, westernZodiac } from "@/lib/personal-profile";
import type { PersonalProfile } from "@/lib/types";
export function PersonalDetailsFields({ value, onChange }: {
    value?: PersonalProfile;
    onChange: (value: PersonalProfile) => void;
}) {
    const t = useTranslations("bootstrap.personal");
    const p = { ...normalizePersonalProfile(undefined), ...value };
    const set = <K extends keyof PersonalProfile>(key: K, value: PersonalProfile[K]) => onChange({ ...p, [key]: value });
    return <div className="personalization-panel"><div className="step-copy"><h2>{t("title")}</h2><p>{t("description")}</p></div>
 <label className="bootstrap-field"><span>{t("name")}</span><input maxLength={100} value={p.preferredName} placeholder={t("namePlaceholder")} onChange={e => set("preferredName", e.target.value)} autoComplete="nickname"/></label>
 <label className="bootstrap-field"><span>{t("about")}</span><textarea aria-label={t("about")} rows={3} maxLength={600} value={p.about} placeholder={t("aboutExample")} onChange={e => set("about", e.target.value)}/><small>{t("aboutHint")}</small></label>
 <hr /><div className="step-copy"><h3>{t("littleThings")}</h3><p>{t("optional")}</p></div>
 <PersonalExtras value={value} onChange={onChange}/>
 </div>;
}
/** Birthday, personality type and whether the assistant may joke about them. All optional. */
export function PersonalExtras({ value, onChange }: {
    value?: PersonalProfile;
    onChange: (value: PersonalProfile) => void;
}) {
    const t = useTranslations("bootstrap.personal");
    const p = { ...normalizePersonalProfile(undefined), ...value };
    const set = <K extends keyof PersonalProfile>(key: K, value: PersonalProfile[K]) => onChange({ ...p, [key]: value });
    const days = p.birthdayMonth ? new Date(Date.UTC(2000, p.birthdayMonth, 0)).getUTCDate() : 31;
    const sign = westernZodiac(p);
    return <>
 <div className="bootstrap-birthday"><label className="bootstrap-field"><span>{t("month")}</span><select value={p.birthdayMonth ?? ""} onChange={e => { const month = Number(e.target.value) || null; const max = month ? new Date(Date.UTC(2000, month, 0)).getUTCDate() : 0; onChange({ ...p, birthdayMonth: month, birthdayDay: p.birthdayDay && p.birthdayDay <= max ? p.birthdayDay : null }); }}><option value="">{t("skipMonth")}</option>{Array.from({ length: 12 }, (_, i) => <option key={i + 1} value={i + 1}>{t(`months.${i + 1}`)}</option>)}</select></label>
 <label className="bootstrap-field"><span>{t("day")}</span><select value={p.birthdayDay ?? ""} onChange={e => set("birthdayDay", Number(e.target.value) || null)}><option value="">{t("skipDay")}</option>{Array.from({ length: days }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}</select></label></div>
 <small className="quiet">{sign ? t("zodiac", { sign: t(`signs.${sign}`) }) : t("noYear")}</small>
 <label className="bootstrap-field"><span>{t("mbti")}</span><select value={p.mbti} onChange={e => set("mbti", e.target.value)}><option value="">{t("unknown")}</option>{mbtiTypes.map(type => <option key={type}>{type}</option>)}</select></label>
 <label className="bootstrap-teasing"><input type="checkbox" checked={p.friendlyTeasing} onChange={e => set("friendlyTeasing", e.target.checked)}/><span>{t("teasing")}</span></label><small className="quiet">{t("teasingHint")}</small>
 </>;
}
export function PersonalProfileSettings({ value, onSave }: {
    value?: PersonalProfile;
    onSave: (profile: PersonalProfile) => Promise<unknown>;
}) {
    const t = useTranslations("bootstrap.personal");
    const [draft, setDraft] = useState(() => normalizePersonalProfile(value));
    const [status, setStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
    async function save() { setStatus("saving"); try {
        await onSave(normalizePersonalProfile(draft));
        setStatus("saved");
    }
    catch {
        setStatus("error");
    } }
    return <div><fieldset className="bootstrap-personal-fields" disabled={status === "saving"}><PersonalDetailsFields value={draft} onChange={value => { setDraft(value); setStatus("idle"); }}/></fieldset><button type="button" className="connect-button" disabled={status === "saving"} onClick={() => void save()}>{t(status === "saving" ? "saving" : "save")}</button>{(status === "saved" || status === "error") && <p role={status === "error" ? "alert" : "status"}>{t(status === "error" ? "saveFailed" : "saved")}</p>}</div>;
}
