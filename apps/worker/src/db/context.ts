import { drizzle } from "drizzle-orm/d1";
import * as schema from "./schema.js";

/** Typed Drizzle client over the D1 binding. Cheap to construct per request. */
export function getDb(d1: D1Database) {
  return drizzle(d1, { schema });
}

export type Db = ReturnType<typeof getDb>;
