// The window's only bridge to the desktop shell: read and change the desktop
// settings, follow and install updates, show the unread count on the app icon, hear when the window is closed, and save a page
// that prints itself (the Diary's book) as a PDF. Runs sandboxed; the main process checks that each call comes from
// the app's own page.
const { contextBridge, ipcRenderer } = require("electron");

if (process.platform === "win32") {
  // Windows Electron can report the overlay as visible in native fullscreen.
  ipcRenderer.on("albarque:window-menu:fullscreen", (_event, fullscreen) => {
    document.documentElement?.toggleAttribute("data-desktop-fullscreen", fullscreen);
  });
}

contextBridge.exposeInMainWorld("albarqueDesktop", {
  ...(process.platform === "win32" ? {
    openWindowMenu: (name, left) => ipcRenderer.invoke("albarque:window-menu:open", name, left)
  } : {}),
  getSettings: () => ipcRenderer.invoke("albarque:settings:get"),
  setSettings: (patch) => ipcRenderer.invoke("albarque:settings:set", patch),
  checkForUpdates: () => ipcRenderer.invoke("albarque:updates:check"),
  installUpdate: () => ipcRenderer.invoke("albarque:updates:install"),
  // Called with the new update state whenever it changes; returns a function that stops listening.
  onUpdateChange: (listener) => {
    if (typeof listener !== "function") return () => {};
    const handler = (_event, state) => listener(state);
    ipcRenderer.on("albarque:updates:changed", handler);
    return () => ipcRenderer.removeListener("albarque:updates:changed", handler);
  },
  // Called when the window is closed while the app keeps running; returns a function that stops listening.
  onPutAway: (listener) => {
    if (typeof listener !== "function") return () => {};
    const handler = () => listener();
    ipcRenderer.on("albarque:window:put-away", handler);
    return () => ipcRenderer.removeListener("albarque:window:put-away", handler);
  },
  openDataFolder: () => ipcRenderer.invoke("albarque:data-folder:open"),
  deleteLocalData: () => ipcRenderer.invoke("albarque:data-folder:delete"),
  setUnreadBadge: (count) => ipcRenderer.invoke("albarque:badge:set", count),
  // Phones that may open this workspace (desktop/phone-access.mjs).
  phoneAccess: (action, value) => ipcRenderer.invoke("albarque:phone-access", action, value),
  savePdf: (request) => ipcRenderer.invoke("albarque:pdf:save", request)
});
