const readOnlyMethods = new Set(["GET", "HEAD", "OPTIONS"]);
/**
 * Scheduled maintenance: while `ALBARQUE_MAINTENANCE_MODE=true`, every request that could
 * change data answers 503. The middleware applies it to pages, `withRouteAuth` to routes in the
 * route envelope, and each other route that changes data calls it directly
 * (`src/lib/maintenance.test.ts` checks routes that declare write methods). Routes that write
 * through a read method must be marked explicitly. The value is read per request.
 */
export function buildMaintenanceResponse(request: { method: string }, writesData = false): Response | undefined {
  if (process.env.ALBARQUE_MAINTENANCE_MODE !== "true" || (!writesData && readOnlyMethods.has(request.method))) {
    return undefined;
  }

  return Response.json(
    { error: "Scheduled maintenance is in progress. Please retry shortly." },
    {
      status: 503,
      headers: { "Retry-After": "900" }
    }
  );
}
