// One download of the extension's own, as its toolbar window lists it.

import {
  CheckCircle2,
  CircleAlert,
  Clock,
  Download as Down,
  FolderOpen,
  Globe,
  Hand,
  ListVideo,
  type LucideIcon,
  Pause,
  Play,
  Search,
  X,
  Zap,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { Mark, Row } from "../kinds.ts";
import { bytes, t, why } from "../words.ts";
import { IconButton, Pic } from "./bits.tsx";
import { ask, useTold } from "./store.ts";

/** An icon and a colour for each state, as the app's (DESIGN.md, Colors). */
const looks: { readonly [is in Mark["is"]]: readonly [LucideIcon, string] } = {
  new: [Clock, "text-muted-foreground"],
  opening: [Clock, "text-muted-foreground"],
  closed: [Clock, "text-muted-foreground"],
  looking: [Search, "text-primary"],
  running: [Down, "text-primary"],
  line: [Clock, "text-muted-foreground"],
  paused: [Pause, "text-muted-foreground"],
  waits: [Clock, "text-muted-foreground"],
  person: [Hand, "text-warning"],
  several: [ListVideo, "text-warning"],
  failed: [CircleAlert, "text-destructive"],
  done: [CheckCircle2, "text-muted-foreground"],
  had: [CheckCircle2, "text-muted-foreground"],
  there: [Clock, "text-muted-foreground"],
};
/** How a download stands, in one line. */
export const lineOf = (r: Row): string => {
  const { mark: m } = r;
  const done = r.done === undefined ? undefined : bytes(r.done);
  const total = r.total === undefined ? undefined : bytes(r.total);
  switch (m.is) {
    case "running":
      if (m.finishing) return t("row.finishing");
      return done === undefined
        ? t("row.starting")
        : total === undefined
          ? t("row.runningSoFar", { done })
          : r.rate === undefined
            ? t("row.runningOf", { done, total })
            : t("row.running", { done, total, rate: bytes(r.rate) });
    case "done":
      return total === undefined ? t("row.finished") : t("row.finishedSize", { size: total });
    case "waits":
      return why(m.code, r.site, false);
    case "person":
      return m.code === undefined ? t("button.person") : why(m.code, r.site, false);
    case "failed":
      return why(m.code, r.site, true);
    case "several":
      return t("row.several");
    case "had":
    case "there":
      return t("button.had");
    case "opening":
    case "closed":
    case "looking":
    case "line":
    case "paused":
      return t(`button.${m.is}`);
    case "new":
      return r.site;
  }
};

export function Bar({ share, running, label }: { share: number; running: boolean; label: string }) {
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuenow={Math.round(share * 100)}
      aria-valuemin={0}
      aria-valuemax={100}
      className="h-1 w-full overflow-hidden rounded-full bg-muted"
    >
      <div
        className={cn(
          "h-full rounded-full transition-[width] duration-400 ease-linear",
          running ? "bg-primary" : "bg-muted-foreground/50",
        )}
        style={{ width: `${Math.max(2, share * 100)}%` }}
      />
    </div>
  );
}

const PRESSES: ReadonlyArray<readonly [code: string, label: Parameters<typeof t>[0], LucideIcon]> =
  [
    ["pause", "row.pause", Pause],
    ["resume", "row.resume", Play],
    ["open_file", "row.open", Play],
    ["show_folder", "row.folder", FolderOpen],
    ["try_now", "row.now", Zap],
  ];
export function DownloadRow({ r }: { r: Row }) {
  const { mark: m } = r;
  const [Icon, tone] = looks[m.is];
  const share =
    m.is === "running" && m.finishing
      ? 1
      : m.is === "running" || m.is === "paused"
        ? m.share
        : undefined;
  const words = lineOf(r);
  const press = (code: string) => ask({ is: "row", task: r.id, code });
  const privately = useTold("privately") === true;
  const signIn = m.is === "person" && !privately ? m.signIn : undefined;
  /** What it wants of the person, under the reason, which then has the row's width to be read in whole. */
  const wants =
    m.is === "several" ? (
      <Button
        size="xs"
        variant="outline"
        onClick={() =>
          ask({
            is: "window",
            pick: {
              title: r.title,
              several: { link: r.link, title: r.title, kind: "video" },
            },
          })
        }
      >
        {t("row.choose")}
      </Button>
    ) : signIn ? (
      <Button
        size="xs"
        variant="outline"
        onClick={() => ask({ is: "signIn", site: signIn.site, task: r.id })}
      >
        {t("row.signIn")}
      </Button>
    ) : m.is === "person" ? (
      <Button size="xs" variant="outline" onClick={() => ask({ is: "show", task: r.id })}>
        {t("row.see")}
      </Button>
    ) : r.presses.includes("retry") ? (
      <Button size="xs" variant="outline" onClick={() => press("retry")}>
        {t("row.retry")}
      </Button>
    ) : undefined;
  return (
    <li className="flex items-center gap-3 px-3 py-1.5">
      <Pic kind="video" className="w-13" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium" title={r.title}>
          <bdi>{r.title}</bdi>
        </p>
        <p
          className={cn(
            "flex items-start gap-1.5 text-xs text-muted-foreground",
            (m.is === "failed" || m.is === "person" || m.is === "several") && tone,
          )}
        >
          <Icon className={cn("mt-px size-3.5 shrink-0", tone)} aria-hidden />
          <span
            className={cn("tabular-nums", wants ? "text-pretty wrap-anywhere" : "truncate")}
            title={words}
          >
            {words}
          </span>
        </p>
        {share === undefined ? null : (
          <div className="mt-1">
            <Bar
              share={share}
              running={m.is === "running"}
              label={t("row.progress", { title: r.title })}
            />
          </div>
        )}
        {wants ? <div className="mt-1">{wants}</div> : null}
      </div>
      <div className="flex shrink-0 items-center">
        {PRESSES.map(([code, label, Does]) =>
          r.presses.includes(code) ? (
            <IconButton key={code} label={t(label)} onClick={() => press(code)}>
              <Does />
            </IconButton>
          ) : null,
        )}
        {r.presses.includes("in_browser") ? (
          <IconButton label={t("row.inBrowser")} onClick={() => press("in_browser")}>
            <Globe />
          </IconButton>
        ) : null}
        {r.presses.includes("cancel") ? (
          <IconButton label={t("row.cancel")} onClick={() => press("cancel")}>
            <X />
          </IconButton>
        ) : null}
      </div>
    </li>
  );
}
