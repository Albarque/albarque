"use client";
import { lazy, Suspense, useEffect, useState, type ComponentProps, type ReactNode } from "react";
import { useManagerWorkspace } from "../manager-workspace/ManagerWorkspaceProvider";
import { TodayProjectionControlContext, TodayProjectionHostContext, TodayUnseenCountContext, type TodayProjectionControl } from "./today-projection-context";
import type { TodayProjectionPublication, TodayProjectionRunner, TodayReadsFactory } from "./today-projection-host";
/**
 * The light half of the Today projection host, safe for the app layout to import. It owns the
 * contexts and loads the projection itself (`today-projection-host`) in a separate chunk, so the
 * loading code is not part of the bundle every route downloads. Never import the host module
 * statically here or anywhere the layout reaches; only `import()` it. A test enforces this.
 *
 * The projection starts when the provider mounts: at once when Today is open, otherwise when the
 * browser is idle. Until it arrives there is no host and no unseen count.
 */

type Runner = typeof TodayProjectionRunner;
/** Waits for an idle moment, so the background projection never competes with the first paint. */
function whenIdle(task: () => void) {
  if (typeof window.requestIdleCallback === "function") {
    const handle = window.requestIdleCallback(task, { timeout: 2000 });
    return () => window.cancelIdleCallback(handle);
  }
  const handle = window.setTimeout(task, 300);
  return () => window.clearTimeout(handle);
}
const LazyRunner = lazy(() => import("./today-projection-host").then(module => ({ default: module.TodayProjectionRunner })));

function ProjectionRunner({ runner: Provided, ...props }: ComponentProps<Runner> & { runner?: Runner }) {
  const [started, setStarted] = useState(props.open);
  if (props.open && !started) setStarted(true);
  useEffect(() => {
    if (!Provided && !started) return whenIdle(() => setStarted(true));
  }, [Provided, started]);
  if (Provided) return <Provided {...props} />;
  if (!started) return null;
  return <Suspense fallback={null}><LazyRunner {...props} /></Suspense>;
}
/**
 * Pass `control` to drive the projection directly. Without it the projection
 * stays idle until a descendant calls `useTodayProjectionActivation`. Pass
 * `reads` to replace where the Today sources come from. Tests may pass
 * `runner` to have the projection present on the first render instead of
 * loaded on demand; the app never does.
 */
export function TodayProjectionProvider({ control, reads, runner, children }: { control?: TodayProjectionControl; reads?: TodayReadsFactory; runner?: Runner; children: ReactNode }) {
  const manager = useManagerWorkspace();
  const [requested, setRequested] = useState<TodayProjectionControl>(null);
  const [published, setPublished] = useState<TodayProjectionPublication | null>(null);
  const effective = control !== undefined ? control : requested;
  // A publication belongs to the User who was signed in when it was made.
  const current = published?.owner === manager.userId ? published : null;
  return <TodayProjectionControlContext.Provider value={setRequested}>
    <TodayProjectionHostContext.Provider value={current?.host ?? null}>
      <TodayUnseenCountContext.Provider value={current?.unseen}>{children}</TodayUnseenCountContext.Provider>
    </TodayProjectionHostContext.Provider>
    <ProjectionRunner runner={runner} key={manager.userId} owner={manager.userId} enabled={effective !== null} open={effective?.open === true} reads={reads} publish={setPublished} />
  </TodayProjectionControlContext.Provider>;
}
