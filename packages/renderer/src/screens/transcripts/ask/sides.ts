// What stands beside an open text: a summary of it and a chat about it.  Each
// is an entry here, in the order of the tabs, drawn inside the open text
// (room/room.ts, `useRoom`); with none, the video stands there alone.
import type { ComponentType } from "react";
import { Chat } from "./Chat";
import { Summary } from "./Summary";

export interface SideProps {
  /** Whether the keyboard goes on in it as it comes to show, where it has a field. */
  readonly focused: boolean;
}
export interface Side {
  readonly id: "summary" | "chat";
  readonly Show: ComponentType<SideProps>;
}
export const sides: ReadonlyArray<Side> = [
  { id: "summary", Show: Summary },
  { id: "chat", Show: Chat },
];
/** What a word or a line means, over the tabs until `onBack`, as `useExplain` keeps it. */
export { Explained } from "./Explained";
export { useExplain } from "./useExplain";
