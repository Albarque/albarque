"use client";
import type { ReactNode } from "react";
import { DownloadProvider } from "@/components/downloads/DownloadProvider";
import { AuthSessionGate } from "@/components/auth/auth-gate";
import { CategoryManagerCacheProvider } from "@/components/email/category-manager-cache";
import { AppShell } from "@/components/chrome/AppShell";
import { ManagerWorkspaceProvider } from "@/components/manager-workspace/ManagerWorkspaceProvider";
import { PrimarySurfaceHost } from "@/components/manager-workspace/PrimarySurfaceHost";
import { TodayProjectionProvider } from "@/components/today/today-projection-provider";
import { DEFAULT_ONBOARDING_TODOS } from "@/lib/onboarding-defaults";
import type { Workspace } from "@/lib/types";
const emptyWorkspaceSeed: Workspace = {
  onboardingComplete: false,
  bootstrapStep: "creator",
  memoryAutoMode: "safe",
  settingsOpen: false,
  onboardingTodos: [...DEFAULT_ONBOARDING_TODOS],
  pendingMutations: [],
  connectors: [],
  emailDrafts: [],
  emailMessages: [],
  noteFolders: [],
  sessions: [],
  notes: [],
  memoryCandidates: [],
  memoryFacts: [],
  canonicalMemoryEntries: [],
  contacts: [],
  opportunities: [],
  tasks: [],
  calendarItems: [],
  plans: [],
  chatMessages: []
};
export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <AuthSessionGate>
      {({ user, signOut }) => (
        <DownloadProvider key={user.id} userId={user.id}>
        <CategoryManagerCacheProvider>
        <ManagerWorkspaceProvider
          authEmail={user.email ?? undefined}
          initialWorkspace={emptyWorkspaceSeed}
          signOut={signOut}
          userId={user.id}
        >
          <TodayProjectionProvider>
            <AppShell>
              <PrimarySurfaceHost owner={user.id}>{children}</PrimarySurfaceHost>
            </AppShell>
          </TodayProjectionProvider>
        </ManagerWorkspaceProvider>
        </CategoryManagerCacheProvider>
        </DownloadProvider>
      )}
    </AuthSessionGate>
  );
}
