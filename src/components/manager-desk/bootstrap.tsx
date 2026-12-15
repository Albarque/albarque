"use client";
import { NotebookPen } from "lucide-react";
import { AlbatrossIcon } from "@/components/primitives/AlbatrossIcon";
import type { FormEvent } from "react";
import { AiProviderSettings } from "@/components/settings/AiProviderSettings";
import { WebSearchSettings } from "@/components/settings/WebSearchSettings";
import { useAiSetupStep } from "./use-ai-setup-step";
import { useTranslations } from "next-intl";
import { resolveBootstrapAgentName } from "./bootstrap-identity";
import { managerVoicePresets, resolveManagerVoice } from "@/lib/manual-manager-voice";
import { normalizePersonalProfile, westernZodiac } from "@/lib/manual-personal-profile";
import { PersonalDetailsFields } from "./personal-details";
import type { BootstrapAnswers, BootstrapStep, PersonalProfile } from "@/lib/types";
const bootstrapSteps: BootstrapStep[] = ["creator", "personalization"];
export function BootstrapScreen({ answers, busy, repairMode = false, step, status, onChange, onStep, onUseBasicSetup, onSubmit, userDisplayName, onUserDisplayNameChange, onPersonalChange }: {
    answers: BootstrapAnswers;
    busy: boolean;
    repairMode?: boolean;
    step: BootstrapStep;
    status: string;
    onChange: (field: keyof BootstrapAnswers, value: string) => void;
    onStep: (step: BootstrapStep) => void;
    onUseBasicSetup: () => void;
    onSubmit: (event: FormEvent<HTMLFormElement>) => void;
    userDisplayName?: string;
    onUserDisplayNameChange?: (value: string) => void;
    onPersonalChange: (value: PersonalProfile) => void;
}) {
    const t = useTranslations("bootstrap");
    const profile = { ...normalizePersonalProfile(undefined), ...answers.personalProfile };
    const name = resolveBootstrapAgentName(answers);
    const first = step === "creator";
    const ai = useAiSetupStep(first);
    const offset = ai.supported ? 1 : 0;
    return <main className="bootstrap-shell"><section className="bootstrap-card bootstrap-profile bootstrap-personal">
  <header className="brand-header"><div className="brand-mark"><AlbatrossIcon size={22} /></div><div><p className="eyebrow">{t("screen.eyebrow")}</p><h1>{repairMode ? t("screen.repairTitle") : t("screen.title")}</h1></div></header>
  <nav className="bootstrap-progress" aria-label={t("screen.progressAria")}>
   {ai.supported && <button type="button" className={ai.open ? "step-pill active" : "step-pill"} disabled={busy} aria-current={ai.open ? "step" : undefined} onClick={() => ai.setOpen(true)}><span>1</span>{t("steps.ai")}</button>}
   {bootstrapSteps.map((item, index) => <button type="button" className={!ai.open && item === step ? "step-pill active" : "step-pill"} key={item} disabled={busy} aria-current={!ai.open && item === step ? "step" : undefined} onClick={() => { ai.setOpen(false); onStep(item); }}><span>{index + 1 + offset}</span>{t(`steps.${item}`)}</button>)}
   <span className="step-pill bootstrap-future-step"><span>{3 + offset}</span>{t("connections.step")}</span>
  </nav>
  {ai.open ? <div>
   <AiProviderSettings />
   <WebSearchSettings onboarding />
   <div className="bootstrap-actions"><button className={ai.configured ? "connect-button" : "secondary-button"} type="button" onClick={() => ai.setOpen(false)}>{t(ai.configured ? "ai.continue" : "ai.skip")}</button></div>
   {!ai.configured && <p className="quiet">{t("ai.skipHint")}</p>}
  </div> : <div className="bootstrap-personal-layout"><form className="bootstrap-form" onSubmit={onSubmit}>
   <fieldset className="bootstrap-personal-fields" disabled={busy}>
   {first ? <PersonalDetailsFields value={profile} onChange={value => { onPersonalChange(value); if (value.preferredName !== profile.preferredName)
        onUserDisplayNameChange?.(value.preferredName); }}/> : <AgentPersonalizationFields answers={answers} onChange={onChange}/>}
   </fieldset>
   <div className="bootstrap-actions">{!first && <button className="secondary-button" type="button" disabled={busy} onClick={() => onStep("creator")}>{t("actions.back")}</button>}{first ? <button key="continue" className="connect-button" disabled={busy} type="button" onClick={event => { event.preventDefault(); onStep("personalization"); }}>{t("actions.next")}</button> : <button key="create" className="connect-button" disabled={busy} type="submit">{busy ? t("actions.generating") : t("actions.generateSetup")}</button>}<button className="secondary-button" disabled={busy} type="button" onClick={onUseBasicSetup}>{t("actions.useBasicSetup")}</button></div>
  </form><aside className="bootstrap-memory-preview"><h2><NotebookPen size={18} aria-hidden/>{t("personal.remembers", { name })}</h2><p className="quiet">{t("personal.memoryDescription")}</p>{profile.preferredName && <p>{profile.preferredName}</p>}<p>{profile.about || t("personal.aboutEmpty")}</p>{westernZodiac(profile) && <p>{profile.birthdayMonth}/{profile.birthdayDay} · {t(`personal.signs.${westernZodiac(profile)}`)}</p>}{profile.mbti && <p>{profile.mbti}</p>}<hr /><p>{profile.friendlyTeasing && (profile.mbti || westernZodiac(profile)) ? t("personal.joke", { type: profile.mbti || t(`personal.signs.${westernZodiac(profile)}`) }) : t("personal.greeting", { name: profile.preferredName || userDisplayName || t("personal.friend") })}</p><small className="quiet">{t("personal.editLater")}</small></aside></div>}
  {status && <p className="agent-status" role="status">{status}</p>}
 </section></main>;
}
export function AgentPersonalizationFields({ answers, onChange, userDisplayName, onUserDisplayNameChange, }: {
    answers: BootstrapAnswers;
    onChange: (field: keyof BootstrapAnswers, value: string) => void;
    userDisplayName?: string;
    onUserDisplayNameChange?: (value: string) => void;
}) {
    const t = useTranslations("bootstrap.personalization");
    const tPreview = useTranslations("bootstrap.voicePreview");
    const previewName = resolveBootstrapAgentName(answers);
    const selectedVoice = resolveManagerVoice(answers.voicePreset);
    return (<div className="personalization-panel">
      <div className="step-copy">
        <h2>{t("title")}</h2>
        <p>{t("description")}</p>
      </div>
      {userDisplayName !== undefined && onUserDisplayNameChange ? (<BootstrapField helper={t("userName.helper")} label={t("userName.label")} maxLength={100} value={userDisplayName} onChange={onUserDisplayNameChange} placeholder={t("userName.placeholder")}/>) : null}
      <div className="voice-grid">
        {managerVoicePresets.map((preset) => (<button className={selectedVoice === preset
                ? "voice-card active"
                : "voice-card"} aria-pressed={selectedVoice === preset} key={preset} onClick={() => onChange("voicePreset", preset)} type="button">
              <strong>{t(`voicePresets.${preset}.label`)}</strong>
              <span>{t(`voicePresets.${preset}.description`)}</span>
            </button>))}
      </div>
      <div className="bootstrap-voice-preview">
        <small>{tPreview("label")}</small>
        <p>{previewName} · “{tPreview(selectedVoice)}”</p>
      </div>
      <BootstrapField helper={t("standingInstruction.helper")} label={t("standingInstruction.label")} value={answers.voiceInstructions} onChange={(value) => onChange("voiceInstructions", value)} placeholder={t("standingInstruction.placeholder")}/>
    </div>);
}
function BootstrapField({ helper, label, maxLength, onChange, placeholder, value, }: {
    helper?: string;
    label: string;
    maxLength?: number;
    onChange: (value: string) => void;
    placeholder: string;
    value: string;
}) {
    return (<label className="bootstrap-field">
      <span>{label}</span>
      {helper ? <small>{helper}</small> : null}
      <input maxLength={maxLength} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} value={value}/>
    </label>);
}
