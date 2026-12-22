"use client";
import { createContext, useContext } from "react";
import type { ManagerWorkspaceValue } from "./ManagerWorkspaceProvider";
/**
 * The workspace context on its own, so a component deep inside a route can read it without
 * importing the provider and everything the provider renders.
 */
export const ManagerWorkspaceContext = createContext<ManagerWorkspaceValue | null>(null);
export function useManagerWorkspace() {
  const context = useContext(ManagerWorkspaceContext);
  if (!context) {
    throw new Error("useManagerWorkspace must be used inside ManagerWorkspaceProvider");
  }
  return context;
}
export function useOptionalManagerWorkspace() {
  return useContext(ManagerWorkspaceContext);
}
