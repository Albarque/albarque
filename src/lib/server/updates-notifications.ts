/** A notification shown by the operating system through the desktop app. */
export type DesktopNotification={title:string;body:string;url:string};
type DesktopGlobal=typeof globalThis&{__albarqueDesktop?:{notify(notification:DesktopNotification):void}};
/** Set by desktop/server.mjs, which forwards notifications to the app's main process. */
export const desktopNotifier=()=>(globalThis as DesktopGlobal).__albarqueDesktop?.notify;
