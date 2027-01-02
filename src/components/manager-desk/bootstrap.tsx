"use client";
import { useTranslations } from "next-intl";
import { resolveBootstrapAgentName } from "./bootstrap-identity";
import { managerVoicePresets, resolveManagerVoice } from "@/lib/manager-voice";
import type { BootstrapAnswers } from "@/lib/types";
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
