/**
 * The folder the app's files are read from. In a packaged desktop app this is
 * inside app.asar, which no process can use as its working folder, so the
 * desktop server passes it in ALBARQUE_APP_DIR. Elsewhere it is the working
 * folder, as before.
 */
export function appRoot() {
  return process.env.ALBARQUE_APP_DIR || process.cwd();
}
