import { config as dotenvConfig } from "dotenv";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

// `.env.local` is loaded first so operator overrides win, and it survives a
// platform rewrite of `.env`. Values already present in process.env are never
// overwritten.
dotenvConfig({ path: ".env.local" });
dotenvConfig({ path: ".env" });

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  throw new Error("DATABASE_URL is required");
}

const globalForDb = globalThis as typeof globalThis & {
  __arenaNextJsPostgresqlPool?: Pool;
};

export const pool =
  globalForDb.__arenaNextJsPostgresqlPool ??
  new Pool({
    connectionString: databaseUrl,
  });

if (process.env.NODE_ENV !== "production") {
  globalForDb.__arenaNextJsPostgresqlPool = pool;
}

// Do not dump PostgreSQL client objects (they may contain credentials) on
// idle connection loss; an operation will surface a sanitized health error.
pool.on("error", () => console.error("postgres_idle_connection_lost"));
export const db = drizzle(pool);
