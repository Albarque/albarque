/**
 * Runs once when the server starts. In local mode it opens the database here,
 * outside any request, so the first page does not wait on migrations and no
 * page render awaits the PGlite instance itself: in development React keeps a
 * copy of awaited values, and that one reaches PGlite's WebAssembly memory.
 *
 * In the desktop app it then starts the background work (mail sync and
 * scheduled sends) that a host process runs for the hosted app.
 */
export async function register() {
  // This exact form lets the edge build drop the Node-only import.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    if (process.env.ALBARQUE_DATABASE !== "local") return;
    const { getLocalDatabase } = await import("@/lib/server/local-db/database");
    await getLocalDatabase();
    if (process.env.ALBARQUE_ENCRYPTION_KEY?.trim()) {
      const { backfillEmailDraftRevisionBodies } = await import("@/lib/server/email-draft-revision-content");
      const { createSupabaseAdmin } = await import("@/lib/server/supabase-admin");
      await backfillEmailDraftRevisionBodies(createSupabaseAdmin()).catch(() => {
        console.error("Could not finish encrypting older email draft revisions. Restart to retry.");
      });
    }
    if (process.env.ALBARQUE_DESKTOP !== "1") return;
    if (process.env.ALBARQUE_BACKGROUND === "off") return;
    const { startDesktopBackgroundOnce } = await import("@/lib/server/background-drain/desktop");
    await startDesktopBackgroundOnce();
  }
}
