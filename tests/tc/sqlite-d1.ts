import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import type { D1Database } from "@cloudflare/workers-types";

export function createTestD1() {
  const sql = new DatabaseSync(":memory:");
  sql.exec("PRAGMA foreign_keys = ON");
  for (const file of readdirSync("worker/migrations")
    .filter((f) => f.endsWith(".sql"))
    .sort()) {
    sql.exec(readFileSync("worker/migrations/" + file, "utf8"));
  }

  function execStatement(query: string, values: SQLInputValue[]) {
    const stmt = sql.prepare(query);
    const trimmed = query.trim().toUpperCase();
    const returnsRows =
      trimmed.startsWith("SELECT") ||
      trimmed.startsWith("WITH") ||
      /\bRETURNING\b/i.test(query);
    if (returnsRows) {
      const results = stmt.all(...values) as Record<string, unknown>[];
      const changes = trimmed.startsWith("SELECT")
        ? 0
        : Number(
            (sql.prepare("SELECT changes() AS c").get() as { c: number }).c,
          );
      return { results, meta: { changes } };
    }
    const res = stmt.run(...values);
    return { results: [], meta: { changes: Number(res.changes) } };
  }

  function prepare(query: string, values: SQLInputValue[] = []) {
    return {
      bind: (...args: SQLInputValue[]) => prepare(query, args),
      first: async <T = Record<string, unknown>>(column?: string): Promise<T | null> => {
        const { results } = execStatement(query, values);
        const row = results[0];
        if (!row) return null;
        return (column ? row[column] : row) as T;
      },
      all: async <T = Record<string, unknown>>() => {
        const out = execStatement(query, values);
        return { ...out, results: out.results as T[] };
      },
      run: async () => execStatement(query, values),
      _exec: () => execStatement(query, values),
    };
  }

  const db = {
    prepare,
    batch: async (stmts: ReturnType<typeof prepare>[]) => {
      sql.exec("BEGIN");
      try {
        const out = stmts.map((s) => s._exec());
        sql.exec("COMMIT");
        return out;
      } catch (error) {
        sql.exec("ROLLBACK");
        throw error;
      }
    },
  } as unknown as D1Database;

  return {
    db,
    sql,
    close: () => sql.close(),
  };
}
