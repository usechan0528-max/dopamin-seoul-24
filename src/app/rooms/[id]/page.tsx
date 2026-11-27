import { Room } from "@/components/companion/Room";
import "../rooms.css";
import { mealNames } from "../meal-names";
export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <Room key={id} id={id} names={await mealNames()} />;
}
