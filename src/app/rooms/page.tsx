import { Listings } from "@/components/companion/Listings";
import "./rooms.css";
import { mealNames } from "./meal-names";
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ planId?: string; segmentId?: string }>;
}) {
  return <Listings {...await searchParams} names={await mealNames()} />;
}
