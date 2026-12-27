// What a press on an entry of the Library does, on its picture and on its line of the table alike.
import { useRef } from "react";
import { howOf } from "@/components/list-grid";
import { useLongPress } from "@/components/task-list";
import type { How } from "@/view/selection";

/** The handlers of the entry `key`: a click picks it, as its keys say, a tap among several picked adds it, and a long-press starts picking. */
export function useEntryPress({
  key,
  bulk,
  onPick,
  onPress,
}: {
  key: string;
  bulk: boolean;
  onPick: (key: string, how: How) => void;
  onPress: (key: string) => void;
}) {
  const touched = useRef(false);
  const long = useRef(false);
  const longPress = useLongPress(() => {
    long.current = true;
    onPress(key);
  });
  return {
    ...longPress,
    onPointerDownCapture: (e: React.PointerEvent) => {
      long.current = false;
      touched.current = e.pointerType === "touch";
    },
    onClick: (e: React.MouseEvent) => {
      if ((e.target as HTMLElement).closest("button, [role=menuitem], [role=checkbox]")) return;
      // The tap that ends a long-press picked it already.
      if (long.current) return void (long.current = false);
      onPick(key, touched.current && bulk ? "toggle" : howOf(e));
    },
  };
}
