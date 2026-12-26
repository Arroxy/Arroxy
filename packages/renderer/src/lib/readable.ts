import { useEffect, useState } from "react";

const READ_MS = 700; // a moment, to read what it asks

/**
 * Whether `question`, another value for each one shown, has shown long enough
 * for a press to be meant for it: a press on its way as the question came was
 * meant for what stood in that place before.
 */
export function useReadable(question: unknown): boolean {
  const [read, setRead] = useState<unknown>();
  useEffect(() => {
    const later = setTimeout(() => setRead(question), READ_MS);
    return () => clearTimeout(later);
  }, [question]);
  return read === question;
}
