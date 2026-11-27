import { DEMO_SNAPSHOT_ID, loadSnapshot } from "@/services/seoul-data";

export async function mealNames(): Promise<Record<string, string>> {
  const { places } = await loadSnapshot(DEMO_SNAPSHOT_ID);
  return Object.fromEntries(
    places.filter((p) => p.kind === "meal").map((p) => [p.id, p.name]),
  );
}
