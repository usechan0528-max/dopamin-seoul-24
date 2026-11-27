import { it } from "vitest";
import { verifyCompanionDatabase } from "./companion-postgres.mjs";

it("enforces companion listing and room contracts across concurrent PostgreSQL sessions", async () => {
  await verifyCompanionDatabase();
}, 90_000);
