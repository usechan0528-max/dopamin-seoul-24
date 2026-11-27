// Mount inside the active room. messageSequence triggers processing after message sync.
export { ProposalPanel } from "./proposal-panel";
export interface ProposalPanelProps {
  roomId: string;
  locale: import("@/components/traveler/labels").Locale;
  messageSequence?: number;
  onEdit?: () => void; // focus the room's message composer
}
