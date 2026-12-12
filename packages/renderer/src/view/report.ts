// What a write's report says beyond the records it changed.
import type { WriteReport } from "@/store";

/** The notices of a write's report, its one write's and the call's own, as a screen shows them. */
export const reportNotices = (report: WriteReport | undefined) => [
  ...(report?.results[0]?.notices ?? []),
  ...(report?.notices ?? []),
];
