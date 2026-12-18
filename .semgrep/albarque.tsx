// Test fixtures for .semgrep/albarque.yaml. Run `semgrep --test --config .semgrep/albarque.yaml .semgrep/albarque.tsx`.
// This file is excluded from scanning (see .semgrepignore) and from the build.
"use client";
import { shell } from "electron";
// ruleid: albarque-server-module-in-client-component
import { getWorkspaceForUser } from "@/lib/server/workspace-store";
// ok: albarque-server-module-in-client-component
import type { WorkspaceRow } from "@/lib/server/workspace-store";
// ok: albarque-server-module-in-client-component
import { cn } from "@/lib/utils";

export function openLink(url: string) {
  // ruleid: albarque-electron-open-external-unchecked
  void shell.openExternal(url);
}

export const windowOptions = {
  // ruleid: albarque-electron-insecure-web-preferences
  webPreferences: { sandbox: false, contextIsolation: true, nodeIntegration: false },
};
// ok: albarque-electron-insecure-web-preferences
export const safeOptions = { webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } };

export async function setRole(tx: { exec(sql: string): Promise<void>; query(sql: string, args: unknown[]): Promise<void> }, role: string, id: string) {
  // ruleid: albarque-sql-built-from-template
  await tx.exec(`set local role ${role}`);
  // ok: albarque-sql-built-from-template
  await tx.query(`select * from items where id = $1`, [id]);
}

// ruleid: albarque-secret-in-public-env
export const leaked = process.env.NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY;
// ok: albarque-secret-in-public-env
export const publicUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;

declare function sanitizeEmailHtmlBody(html: string): string;
export function Body({ html }: { html: string }) {
  // ruleid: albarque-unsanitised-html
  const raw = <div dangerouslySetInnerHTML={{ __html: html }} />;
  // ok: albarque-unsanitised-html
  const clean = <div dangerouslySetInnerHTML={{ __html: sanitizeEmailHtmlBody(html) }} />;
  return <>{raw}{clean}</>;
}
void getWorkspaceForUser; void cn;
