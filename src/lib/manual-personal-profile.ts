import type { PersonalProfile } from "./types";
export const mbtiTypes = ["INTJ", "INTP", "ENTJ", "ENTP", "INFJ", "INFP", "ENFJ", "ENFP", "ISTJ", "ISFJ", "ESTJ", "ESFJ", "ISTP", "ISFP", "ESTP", "ESFP"];
export function normalizePersonalProfile(value: unknown): PersonalProfile {
    const p = value && typeof value === "object" ? value as Record<string, unknown> : {};
    const text = (key: string, limit: number) => typeof p[key] === "string" ? p[key].trim().slice(0, limit) : "";
    const month = typeof p.birthdayMonth === "number" && Number.isInteger(p.birthdayMonth) && p.birthdayMonth >= 1 && p.birthdayMonth <= 12 ? p.birthdayMonth : null;
    // The day may be chosen before the month; without a month any day of a month counts.
    const maxDay = month ? new Date(Date.UTC(2000, month, 0)).getUTCDate() : 31;
    const day = typeof p.birthdayDay === "number" && Number.isInteger(p.birthdayDay) && p.birthdayDay >= 1 && p.birthdayDay <= maxDay ? p.birthdayDay : null;
    const mbti = text("mbti", 4).toUpperCase();
    return { preferredName: text("preferredName", 100), about: text("about", 600), birthdayMonth: month, birthdayDay: day, mbti: mbtiTypes.includes(mbti) ? mbti : "", friendlyTeasing: p.friendlyTeasing === true };
}
export function westernZodiac(profile: PersonalProfile): string {
    const p = normalizePersonalProfile(profile);
    if (!p.birthdayMonth || !p.birthdayDay)
        return "";
    const cut = [20, 19, 21, 20, 21, 21, 23, 23, 23, 23, 22, 22];
    const signs = ["Capricorn", "Aquarius", "Pisces", "Aries", "Taurus", "Gemini", "Cancer", "Leo", "Virgo", "Libra", "Scorpio", "Sagittarius", "Capricorn"];
    return signs[p.birthdayMonth - 1 + Number(p.birthdayDay >= cut[p.birthdayMonth - 1])];
}
