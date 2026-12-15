/* Notification-only worker: no response caching and no offline auth state. */
self.addEventListener("push", event => {
  let payload;
  try { payload = event.data.json(); } catch { return; }
  if (!payload || typeof payload.messageId !== "string") return;
  const body = payload.locale === "ja" ? "新しいアップデートがあります。" : payload.locale === "zh-CN" ? "你有一条新动态。" : "You have a useful update.";
  event.waitUntil(self.registration.showNotification("Albarque", {
    body, tag: "update-" + payload.messageId,
    data: {url: "/updates?message=" + encodeURIComponent(payload.messageId)}
  }));
});
self.addEventListener("notificationclick", event => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || "/updates", self.location.origin);
  if (target.origin !== self.location.origin || target.pathname !== "/updates") return;
  event.waitUntil(clients.matchAll({type:"window",includeUncontrolled:true}).then(async windows => {
    for (const window of windows) {
      if (new URL(window.url).origin === target.origin) {
        await window.navigate(target.href); return window.focus();
      }
    }
    return clients.openWindow(target.href);
  }));
});
