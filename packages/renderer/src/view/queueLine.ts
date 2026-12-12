// The queue in one line, as the tray's menu shows it: the client's words
// (`queueLineText`), so the command line says the same.
import { queueLineText } from "@arroxy/client/status";
import { useStore } from "../store";
import { useText } from "../i18n";

export { downloadingCount, needsYouCount } from "@arroxy/client/status";

export function useQueueLine() {
  const s = useStore();
  const x = useText();
  return queueLineText(x.t, s.queue, s.queue.message);
}
