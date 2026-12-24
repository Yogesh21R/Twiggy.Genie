import { Pool } from "pg";
import dotenv from "dotenv";
dotenv.config();

// Render accepts a raw value, but copied dotenv lines and Neon CLI snippets
// may include a label or shell quotes. Only parse text, never run commands.
export function databaseUrl(raw?: string) {
  if (raw === undefined) return undefined;
  const unquote = (s: string) => s.trim().replace(/^(['"])(.*)\1$/, "$2").trim();
  const value = unquote(unquote(raw).replace(/^(?:DATABASE_URL\s*=\s*|psql\s+)/i, ""));
  try {
    const uri = new URL(value);
    if (/^postgres(?:ql)?:\/\//i.test(value) && uri.hostname && uri.hostname !== "base" && !/\s/.test(value)) {
      return value;
    }
  } catch {
    // URL errors can contain credentials. Do not log the input.
  }
  throw new Error("Invalid DATABASE_URL. Set the full PostgreSQL connection URI in Render Environment.");
}

const connectionString = databaseUrl(process.env.DATABASE_URL);
export const pool = new Pool({
  connectionString,
  ssl: connectionString && new URL(connectionString).hostname === "localhost" ? false : { rejectUnauthorized: true },
});
