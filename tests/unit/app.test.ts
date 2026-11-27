import { expect, test } from "vitest";
import { metadata } from "../../src/app/layout";

test("the mobile page has a Korean title", () => {
  expect(metadata.title).toBe("서울 나이트메이트");
});
