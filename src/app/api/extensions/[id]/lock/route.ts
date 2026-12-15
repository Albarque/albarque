import { NextResponse, type NextRequest } from "next/server";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { catalogExtension } from "@/lib/server/extensions/catalog";
import { getInstall, updateLock } from "@/lib/server/extensions/store";
import { extensionErrorResponse, noStore } from "@/lib/server/extensions/api";
import { clearUnlockCookie, isPin, isUnlocked, LOCK_MINUTES, newLock, setUnlockCookie, tryLock } from "@/lib/server/extensions/lock";
export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, ...noStore });
async function load(userId: string, id: string) {
  return catalogExtension(id) ? await getInstall(userId, id) : undefined;
}
/** Whether the extension has a lock and whether this browser has it open. */
export const GET = withRouteAuth(async (user, request: NextRequest, context: Context) => {
  const { id } = await context.params;
  try {
    const install = await load(user.id, id);
    if (!install) return json({ error: "not_found" }, 404);
    const lock = install.settings.lock;
    return json({ enabled: Boolean(lock), unlocked: isUnlocked(request, user.id, install), minutes: lock?.minutes ?? null, retryAt: lock?.blockedUntil ?? null });
  } catch (error) {
    return extensionErrorResponse(error);
  }
});
/**
 * One lock action:
 * - `unlock` {pin}: open the pages for the lock's minutes.
 * - `touch`: keep an open session open (the page calls it while in use).
 * - `lock`: close this session now.
 * - `set` {pin, currentPin?}: add a lock, or change the PIN. Returns a new recovery code, shown once.
 * - `recover` {code, pin}: forgot the PIN; the recovery code sets a new one.
 * - `minutes` {minutes}: how long it stays open without activity (needs an open session).
 * - `off` {pin}: remove the lock.
 */
export const POST = withRouteAuth(async (user, request: NextRequest, context: Context) => {
  const { id } = await context.params;
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body.action !== "string") return json({ error: "invalid" }, 400);
  try {
    const install = await load(user.id, id);
    if (!install) return json({ error: "not_found" }, 404);
    const lock = install.settings.lock;
    const open = isUnlocked(request, user.id, install);

    if (body.action === "set") {
      if (!isPin(body.pin)) return json({ error: "invalid", problems: ["the PIN must be 4 to 12 digits"] }, 400);
      if (lock) {
        if (!isPin(body.currentPin)) return json({ error: "invalid" }, 400);
        const check = await tryLock(user.id, install, { pin: body.currentPin });
        if (!check.ok) return json({ error: check.reason, retryAt: check.retryAt ?? null }, check.reason === "wait" ? 429 : 403);
      }
      const minutes = typeof body.minutes === "number" ? body.minutes : undefined;
      const next = await newLock(body.pin, lock, minutes);
      const updated = await updateLock(user.id, install, (current) => ({ ...next.lock, minutes: LOCK_MINUTES.includes(minutes as never) ? next.lock.minutes : current?.minutes ?? next.lock.minutes }));
      const saved = updated.settings.lock!;
      const response = json({ enabled: true, unlocked: true, minutes: saved.minutes, recoveryCode: next.recoveryCode });
      setUnlockCookie(response, request, user.id, id, saved);
      return response;
    }

    if (!lock) return json({ enabled: false, unlocked: true, minutes: null });

    switch (body.action) {
      case "unlock": {
        const check = await tryLock(user.id, install, { pin: typeof body.pin === "string" ? body.pin : "" });
        if (!check.ok) return json({ error: check.reason, retryAt: check.retryAt ?? null }, check.reason === "wait" ? 429 : 403);
        const response = json({ enabled: true, unlocked: true, minutes: check.lock.minutes });
        setUnlockCookie(response, request, user.id, id, check.lock);
        return response;
      }
      case "touch": {
        const response = json({ enabled: true, unlocked: open, minutes: lock.minutes });
        if (open) setUnlockCookie(response, request, user.id, id, lock);
        return response;
      }
      case "lock": {
        const response = json({ enabled: true, unlocked: false, minutes: lock.minutes });
        clearUnlockCookie(response, id);
        return response;
      }
      case "recover": {
        if (typeof body.code !== "string" || !isPin(body.pin)) return json({ error: "invalid", problems: ["the PIN must be 4 to 12 digits"] }, 400);
        const check = await tryLock(user.id, install, { code: body.code });
        if (!check.ok) return json({ error: check.reason, retryAt: check.retryAt ?? null }, check.reason === "wait" ? 429 : 403);
        const next = await newLock(body.pin, lock);
        const updated = await updateLock(user.id, install, (current) => ({ ...next.lock, minutes: current!.minutes }));
        const saved = updated.settings.lock!;
        const response = json({ enabled: true, unlocked: true, minutes: saved.minutes, recoveryCode: next.recoveryCode });
        setUnlockCookie(response, request, user.id, id, saved);
        return response;
      }
      case "minutes": {
        if (!open) return json({ error: "locked" }, 423);
        if (!LOCK_MINUTES.includes(body.minutes as never)) return json({ error: "invalid" }, 400);
        const updated = await updateLock(user.id, install, (current) => ({ ...current!, minutes: body.minutes as number }));
        const next = updated.settings.lock!;
        const response = json({ enabled: true, unlocked: true, minutes: next.minutes });
        setUnlockCookie(response, request, user.id, id, next);
        return response;
      }
      case "off": {
        const check = await tryLock(user.id, install, { pin: typeof body.pin === "string" ? body.pin : "" });
        if (!check.ok) return json({ error: check.reason, retryAt: check.retryAt ?? null }, check.reason === "wait" ? 429 : 403);
        await updateLock(user.id, install, () => null);
        const response = json({ enabled: false, unlocked: true, minutes: null });
        clearUnlockCookie(response, id);
        return response;
      }
      default:
        return json({ error: "invalid" }, 400);
    }
  } catch (error) {
    return extensionErrorResponse(error);
  }
});
