import type { Database } from "./database.types";
type PublicTables = Database["public"]["Tables"];
export type GeneratedRow<Table extends keyof PublicTables> = PublicTables[Table]["Row"];
