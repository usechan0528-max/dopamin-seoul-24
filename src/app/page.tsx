import { Traveler } from "@/components/traveler/traveler";
import { DEMO_SNAPSHOT_ID, loadSnapshot } from "@/services/seoul-data";

export default async function Home() {
  return <Traveler snapshot={await loadSnapshot(DEMO_SNAPSHOT_ID)} />;
}
