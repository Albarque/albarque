import { NextRequest, NextResponse } from "next/server";
import { buildMaintenanceResponse } from "@/lib/maintenance";
import type { User } from "@supabase/supabase-js";
import * as supabaseServer from "./supabase-server";
import { AiAccessError } from "./ai-capabilities";
import { withEtag } from "./conditional-response";
/**
 * Deep module for the repeated route-handler envelope:
 * authenticate -> run handler -> map thrown errors to HTTP responses.
 *
 * A mapper may return:
 * - `{ status, body }`  -> responded as JSON (authApiErrorResponse, emailApiErrorResponse, ...)
 * - a status `number`   -> responded as `{ error: <message> }` with that status
 * - a `Response`/`NextResponse` -> returned untouched
 * - `undefined`/`null`  -> not handled; the next mapper runs
 *
 * Errors are always offered to `authApiErrorResponse` first (matching every
 * existing route), then to `options.mappers` in order. When nothing maps, the
 * fallback responds (default: `{ error: <message> }` with status 500), matching
 * the catch-all body every wrapped route used before.
 */

type RouteErrorMapping = { status: number; body: unknown };
type RouteErrorMapperResult = RouteErrorMapping | number | Response | undefined | null;
export type RouteErrorMapper = (error: unknown) => RouteErrorMapperResult;
type RouteErrorFallback =
  | {
      status?: number;
      message?: string | ((error: unknown) => string);
    }
  | ((error: unknown) => Response);
export interface WithRouteAuthOptions {
  /**
   * Pass the incoming request to requireAuthenticatedUser so `Authorization:
   * Bearer <token>` clients are accepted. Routes that historically called
   * requireAuthenticatedUser() with no request must leave this off.
   */
  bearer?: boolean;
  /**
   * Reads (GET and HEAD) accept a locally verified access token, so they skip the auth round trip;
   * a revoked session works on them until its token expires. Set this on a read that must see
   * revocation at once. Changes to data, admin and super-admin routes always ask the auth service.
   */
  freshAuth?: boolean;
  /** Treat this route as a write for maintenance mode even if it uses GET. */
  maintenanceWrite?: boolean;
  /** Domain error mappers, consulted in order after authApiErrorResponse. */
  mappers?: RouteErrorMapper[];
  /** Response when no mapper claims the error. Default: `{ error: message }`, status 500. */
  fallback?: RouteErrorFallback;
}
type RouteHandler<TPrincipal, TContext> = (
  principal: TPrincipal,
  request: NextRequest,
  context: TContext
) => Response | Promise<Response>;
/**
 * The Next.js route type checker validates every exported handler. Dynamic
 * routes ([id]/route.ts) require the second parameter to be present and
 * typed { params: Promise<...> }; static routes must not declare one at all
 * (a present optional parameter trips the validator's ParamCheck constraint
 * against undefined). We infer TContext from the handler and return:
 *   - a function with a *required* TContext second parameter for dynamic
 *     routes, so withRouteAuth((u, r, ctx: { params: ... }) => ...) lines
 *     up with the route file's GET = withRouteAuth(...) export;
 *   - a function with a `never` second parameter for static routes — never
 *     satisfies the ParamCheck constraint without introducing a runtime
 *     requirement on the argument that Next passes positionally.
 */
export type WithRouteAuthHandler<TContext> =
  unknown extends TContext
    ? (request: Request) => Promise<Response>
    : (request: Request, context: TContext) => Promise<Response>;
export function withRouteAuth<TContext>(
  handler: RouteHandler<User, TContext>,
  options?: WithRouteAuthOptions
): WithRouteAuthHandler<TContext>;
export function withRouteAuth<TContext>(
  // `never` keeps both overloads assignable (handler params are contravariant);
  // the actual principal type is declared on each overload.
  handler: (principal: never, request: NextRequest, context: TContext) => Response | Promise<Response>,
  options: WithRouteAuthOptions = {}
): WithRouteAuthHandler<TContext> {
  return async (request: Request, context?: TContext) => {
    const maintenance = buildMaintenanceResponse(request, options.maintenanceWrite);
    if (maintenance) return maintenance;
    try {
      const principal = await supabaseServer.requireAuthenticatedUser(options.bearer ? request : undefined, {
            localCheck: !options.freshAuth && (request.method === "GET" || request.method === "HEAD"),
          });
      return await withEtag(request, await handler(principal as never, request as NextRequest, context as TContext));
    } catch (error) {
      return routeErrorResponse(error, options);
    }
  };
}
function routeErrorResponse(error: unknown, options: WithRouteAuthOptions): Response {
  if (error instanceof AiAccessError) return NextResponse.json({ error: error.message, code: error.code, ai: error.capabilities }, { status: error.status });
  const auth = supabaseServer.authApiErrorResponse(error);
  if (auth) return NextResponse.json(auth.body, { status: auth.status });

  for (const mapper of options.mappers ?? []) {
    const response = normalizeMapperResult(mapper(error), error);
    if (response) return response;
  }

  return fallbackErrorResponse(error, options.fallback);
}
function normalizeMapperResult(result: RouteErrorMapperResult, error: unknown): Response | undefined {
  if (result === undefined || result === null) return undefined;
  if (typeof result === "number") {
    return NextResponse.json({ error: defaultErrorMessage(error) }, { status: result });
  }
  if (result instanceof Response) return result;
  return NextResponse.json(result.body, { status: result.status });
}
function fallbackErrorResponse(error: unknown, fallback?: RouteErrorFallback): Response {
  if (typeof fallback === "function") return fallback(error);
  const status = fallback?.status ?? 500;
  const message = fallback?.message;
  const text = typeof message === "function" ? message(error) : (message ?? defaultErrorMessage(error));
  return NextResponse.json({ error: text }, { status });
}
function defaultErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
