import { expect, it } from "vitest";
import {
  mergeMessages,
  type RoomMessage,
} from "../src/services/room-messaging";

it("orders reconnect pages and merges a redelivery without duplicating the original", () => {
  const row: RoomMessage = {
    id: "a",
    room_id: "r",
    sender_id: "u",
    seq: 1,
    original: "안녕",
    language: "ko",
    translations: {},
  };
  const next = { ...row, id: "b", seq: 2 };
  expect(
    mergeMessages([next, row], [{ ...row, translations: { en: "Hello" } }]),
  ).toEqual([{ ...row, translations: { en: "Hello" } }, next]);
});
