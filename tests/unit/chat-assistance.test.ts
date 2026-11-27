import { it, expect, vi } from "vitest";
import { processAssistance } from "@/services/chat-assistance";

it("one-sided consent never calls the generator", async () => {
  const generate = vi.fn();
  const commit = vi.fn();
  await processAssistance(null, generate, commit);
  expect(generate).not.toHaveBeenCalled();
  expect(commit).not.toHaveBeenCalled();
});
