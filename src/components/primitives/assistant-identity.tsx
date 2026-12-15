"use client";
import { createContext, useContext, type ReactNode } from "react";
import { localizedCopy } from "@/lib/preferences";
const Identity = createContext("Mina");
export function AssistantIdentityProvider({ name, children }: { name: string; children: ReactNode }) {
  return <Identity.Provider value={name.trim() || "Mina"}>{children}</Identity.Provider>;
}
export function useAssistantIdentity(locale: string) {
  const name = useContext(Identity);
  return { name,
    chat: localizedCopy(locale, `Chat with ${name}`, `与 ${name} 聊聊`, `${name} と話す`),
    message: localizedCopy(locale, `Message ${name}`, `给 ${name} 留言`, `${name} にメッセージ`),
  };
}
