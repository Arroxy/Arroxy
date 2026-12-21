// The bar under Explore's toolbar that says why a page isn't shown, or isn't
// shown whole, and what to do about it: a failure red, one that needs the
// user amber, one Arroxy fixes by itself plain.
import { CircleAlert, Info, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { PageProblem } from "@/store";
import { useText } from "@/i18n";
import type { ArroxyDoes } from "./ArroxyView";

export const looks = {
  failed: { icon: CircleAlert, tone: "bg-destructive/10", mark: "text-destructive" },
  needsYou: { icon: TriangleAlert, tone: "", mark: "text-warning" },
  info: { icon: Info, tone: "bg-muted", mark: "text-muted-foreground" },
} as const;

/**
 * `look`'s bar with `children` as its words and `actions` at its end; a
 * plain one is a status, the rest alerts. It spans its screen under a line,
 * or, `boxed`, sits within a column as a box of its own.
 */
export function Bar({
  look,
  children,
  actions,
  boxed,
}: {
  look: (typeof looks)[keyof typeof looks];
  children: React.ReactNode;
  actions?: React.ReactNode;
  boxed?: boolean;
}) {
  const Icon = look.icon;
  return (
    <div
      role={look === looks.info ? "status" : "alert"}
      className={`flex items-center gap-2 px-3 py-2 text-sm ${boxed ? "rounded-[10px] border" : "border-b"} ${look.tone}`}
    >
      <Icon className={`size-4 shrink-0 ${look.mark}`} aria-hidden />
      <span className="min-w-0 flex-1">{children}</span>
      {actions}
    </div>
  );
}

/** How a problem's bar looks: a hold or a page gone is said plainly, the rest as a failure. */
export const lookOf = (problem: PageProblem) =>
  problem._tag === "gone" || problem._tag === "held" ? looks.info : looks.failed;

/** The words of a problem a read from a site gave. */
export function ProblemWords({ problem }: { problem: PageProblem }) {
  const x = useText();
  return problem._tag === "gone" ? (
    problem.private ? (
      x.t("explore.view.problem.private")
    ) : (
      <bdi>{problem.text}</bdi>
    )
  ) : problem._tag === "held" ? (
    x.code("hold", problem.hold)
  ) : problem._tag === "empty" ? (
    x.t("explore.view.problem.empty")
  ) : problem._tag === "route" ? (
    x.t("explore.view.problem.route")
  ) : problem._tag === "comments_off" ? (
    x.t("explore.watch.comments.off")
  ) : (
    x.t("explore.view.problem.unreadable")
  );
}

/** The words of a problem a page's read gave, and what is to be done about it. */
export function Problem({
  problem,
  does,
  reload,
}: {
  problem: PageProblem;
  does: Pick<ArroxyDoes, "address" | "original" | "lookUp">;
  reload: () => void;
}) {
  const x = useText();
  const lookUp =
    does.lookUp !== undefined &&
    (problem._tag === "unreadable" ||
      problem._tag === "empty" ||
      (problem._tag === "gone" && problem.private));
  return (
    <Bar
      look={lookOf(problem)}
      actions={
        <>
          {problem._tag === "gone" ? null : (
            <Button size="xs" variant="outline" className="shrink-0" onClick={reload}>
              {x.t("explore.view.reload")}
            </Button>
          )}
          {does.address === "" ? null : (
            <Button
              size="xs"
              variant="outline"
              className="shrink-0"
              onClick={() => does.original(does.address)}
            >
              {x.t("explore.view.openOriginal")}
            </Button>
          )}
          {lookUp ? (
            <Button size="xs" variant="outline" className="shrink-0" onClick={does.lookUp}>
              {x.t("explore.view.lookUp")}
            </Button>
          ) : null}
        </>
      }
    >
      <ProblemWords problem={problem} />
    </Bar>
  );
}
