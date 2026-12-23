// @ts-check
/**
 * The app server (desktop/app-server.mjs), run by the main process as an
 * Electron utility process. Next.js cannot render inside Electron's main
 * process (its response streams fail there with "ArrayBuffer is not
 * detachable"), and a separate process also keeps a server crash from taking
 * the window with it.
 *
 * Protocol over `process.parentPort`:
 *   parent → { type: "start", port, secret, dev, appDir, dataDir, allowNewerData, notificationsSupported }
 *   child  → { type: "ready" } or { type: "failed", message, code }
 *            code "newer-data": a newer Albarque changed the database, and
 *            allowNewerData was not set (src/lib/server/local-db/database.ts).
 *   parent → { type: "stop" }   child stops background work, closes the server
 *                               and database, then exits.
 *   child  → { type: "notify", title, body, url }   show an OS notification
 *                               (only offered when "start" says the system supports them).
 *   child  → { type: "sign-in-return", path }   the browser came back from
 *                               mail or calendar sign-in; finish it in the window.
 *   parent → { type: "phone-access", id, action, value }   read or change phone access.
 *   child  → { type: "phone-access-result", id, state } or { …, id, error }
 */
import { phoneAccessCommand, startServer, stopServer } from "./app-server.mjs";
import { createStatementPdfIpcClient } from "./statement-pdf-process.mjs";

const parentPort = /** @type {any} */ (process).parentPort;
if (!parentPort) throw new Error("desktop/server.mjs must run as an Electron utility process.");

// Update notifications go to the main process, which shows them through the
// operating system (src/lib/server/updates-notifications.ts).
/** @type {any} */ (globalThis).__albarqueDesktop = {
  readStatementPdf: createStatementPdfIpcClient(parentPort),
  notify(/** @type {{ title: string, body: string, url: string }} */ notification) {
    parentPort.postMessage({ type: "notify", title: String(notification.title), body: String(notification.body), url: String(notification.url) });
  }
};

parentPort.on("message", (/** @type {{ data: any }} */ event) => {
  const message = event.data;
  if (message?.type === "start") {
    // Where the system can't show notifications, offer no notifier, so nothing (a daily reminder,
    // say) counts one as shown.
    if (message.notificationsSupported === false) delete /** @type {any} */ (globalThis).__albarqueDesktop.notify;
    const { port, secret, encryptionKey, dev, appDir, dataDir, allowNewerData } = message;
    startServer({
      port,
      secret,
      encryptionKey,
      dev,
      appDir,
      dataDir,
      allowNewerData: allowNewerData === true,
      temporarySession: message.temporarySession === true,
      // A temporary session leaves nothing behind, so it takes no phones.
      phoneAccess: message.temporarySession === true ? undefined : {
        onPaired: (name) => parentPort.postMessage({
          type: "notify", title: "Phone connected", body: `${name} can now open Albarque. If this wasn't you, remove it in Settings, Desktop app.`, url: "/settings/app"
        })
      },
      onSignInReturn: (path) => parentPort.postMessage({ type: "sign-in-return", path })
    }).then(
      () => parentPort.postMessage({ type: "ready" }),
      (error) =>
        parentPort.postMessage({
          type: "failed",
          code: isNewerDataError(error) ? "newer-data" : null,
          message: error instanceof Error ? error.stack ?? error.message : String(error)
        })
    );
  } else if (message?.type === "phone-access") {
    const { id, action, value } = message;
    void phoneAccessCommand(action, value).then(
      (state) => parentPort.postMessage({ type: "phone-access-result", id, state }),
      (error) => parentPort.postMessage({ type: "phone-access-result", id, error: error instanceof Error ? error.message : "failed" })
    );
  } else if (message?.type === "stop") {
    void stopServer().finally(() => process.exit(0));
  }
});

/**
 * Next.js passes an error from its startup hook on as it is, with a longer
 * message; look at the code along the cause chain, not the class, which the
 * bundle has its own copy of.
 * @param {unknown} error
 */
function isNewerDataError(error) {
  for (let e = /** @type {any} */ (error), depth = 0; e && depth < 5; e = e.cause, depth += 1) {
    if (e.code === "ALBARQUE_NEWER_DATABASE") return true;
  }
  return false;
}
