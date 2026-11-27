// Mount inside the active room. messageSequence triggers processing after message sync.
export { ProposalPanel } from "./proposal-panel";
export interface ProposalPanelProps {
  roomId: string;
  locale: string;
  messageSequence?: number;
  onEdit?: () => void; // focus the room's message composer
}
