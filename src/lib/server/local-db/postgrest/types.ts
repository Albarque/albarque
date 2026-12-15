/** The subset of a PGlite connection or transaction the adapter uses. */
export type Queryable = {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: T[]; affectedRows?: number }>;
  exec(sql: string): Promise<unknown>;
};
/** Who is making the request, decided from the Authorization header. */
export type RequestRole =
  | { role: "service_role"; claims: Record<string, unknown> }
  | { role: "authenticated"; claims: Record<string, unknown> & { sub: string } }
  | { role: "anon"; claims: Record<string, unknown> };
