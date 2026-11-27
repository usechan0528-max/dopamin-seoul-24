import { expect, it } from "vitest";
import { decisionStatus } from "../legacy/src/services/shared-agreement";

it("a stale acceptance returns conflict with the server card", () => {
  const latest = { proposal: { version: 2 } };
  expect(decisionStatus({ conflict: true, ...latest })).toBe(409);
});
it("successful decisions return HTTP 200", () => {
  expect(decisionStatus({ conflict: false, agreement: { version: 2 } })).toBe(
    200,
  );
});
