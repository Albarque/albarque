"use client";
import { createContext, useContext } from "react";
export type ChangePasswordInput = {
  currentPassword: string;
  newPassword: string;
};
export type MfaFactorSummary = {
  id: string;
  friendlyName: string | null;
  status: "verified" | "unverified";
};
export type MfaEnrollResult = {
  factorId: string;
  qrCode: string;
  secret: string;
  uri: string;
};
export type MfaSessionApi = {
  listFactors: () => Promise<MfaFactorSummary[]>;
  enrollTotp: (friendlyName?: string) => Promise<MfaEnrollResult>;
  verifyTotp: (input: { factorId: string; code: string }) => Promise<void>;
  unenrollFactor: (factorId: string) => Promise<void>;
};
export type AuthSessionContextValue = {
  changePassword: (input: ChangePasswordInput) => Promise<void>;
  signOutOtherSessions?: () => Promise<void>;
  mfa?: MfaSessionApi;
};
export const AuthSessionContext = createContext<AuthSessionContextValue | null>(null);
export function useAuthSession() {
  const context = useContext(AuthSessionContext);
  if (!context) {
    throw new Error("useAuthSession must be used inside AuthSessionGate.");
  }
  return context;
}
