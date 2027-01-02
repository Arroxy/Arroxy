// What Arroxy is for and what is up to the person, which a person has to have
// read before anything added here downloads: first start's last step before Done, and
// a page of its own over the window for a person whose first start is over, as
// after an update (DESIGN.md, "What Arroxy is for").  Its one button is the
// answer; closing the window answers nothing, so the page is there again at the
// next opening.
import { CircleCheck, ExternalLink, Scale, ShieldQuestionMark } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { APP_LINKS } from "@arroxy/client/appLinks";
import { codeKey } from "@arroxy/client/text";
import {
  type TermsPoint,
  termsHeading,
  termsPoint,
  termsPoints,
  termsText,
} from "@arroxy/client/terms";
import { Button } from "@/components/ui/button";
import { useText } from "@/i18n";
import { type Queue, useStore } from "@/store";
import { unsaved } from "@/view/refused";
import { StepFrame } from "./StepFrame";

const icons = {
  for: CircleCheck,
  you: Scale,
  unchecked: ShieldQuestionMark,
} as const satisfies { readonly [P in TermsPoint]: unknown };

/** The points with their icons, for a page that lays them out as its own rows. */
export const useTermsPoints = () => {
  const x = useText();
  return termsPoints.map((id) => {
    const Icon = icons[id];
    return { id, icon: <Icon aria-hidden />, ...termsPoint(x.t, id) };
  });
};

/** The queue's notice that asks, while nobody has answered in any client. */
export const termsNoticeOf = (queue: Queue) =>
  queue.notices.find((n) => n.code === "terms_unanswered");

/** The text, less its heading. */
export function TermsBody() {
  const x = useText();
  return (
    <div className="flex flex-col gap-4">
      <section className="divide-y rounded-xl border bg-card">
        {useTermsPoints().map(({ id, icon, title, text }) => (
          <div key={id} className="flex items-start gap-3 px-4 py-3">
            <span className="flex size-5 shrink-0 items-center justify-center text-muted-foreground [&>*]:size-4">
              {icon}
            </span>
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-medium">{title}</h2>
              <p className="mt-0.5 text-xs text-muted-foreground">{text}</p>
            </div>
          </div>
        ))}
      </section>
      <p className="flex flex-wrap gap-x-3 gap-y-1 px-1 text-xs text-muted-foreground">
        <a
          className="inline-flex items-center gap-1 rounded text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
          href={APP_LINKS.terms}
          target="_blank"
          rel="noopener noreferrer"
        >
          {termsText(x.t, "full")} <ExternalLink className="size-3" aria-hidden />
        </a>
        <span>{termsText(x.t, "again")}</span>
      </p>
    </div>
  );
}

/** The one button.  `onAnswered`: the core has the answer, this window's or, sooner, another client's. */
export function Understand({ onAnswered }: { onAnswered?: () => void }) {
  const s = useStore();
  const x = useText();
  const [sending, setSending] = useState(false);
  const action = termsNoticeOf(s.queue)?.actions.find((a) => a.code === "understand");
  const press = async () => {
    if (action !== undefined) {
      setSending(true);
      const no = await unsaved(s.send(action, undefined, { quiet: true }));
      setSending(false);
      if (no !== undefined) return s.toast({ key: "firstStart.notSaved" });
    }
    onAnswered?.();
  };
  return (
    <Button disabled={sending} onClick={() => void press()}>
      {x.t(codeKey("action", "understand"))}
    </Button>
  );
}

/** The page of its own, while the question stands and first start is over. */
export function TermsPage({ updated }: { updated: boolean }) {
  const x = useText();
  const id = useId();
  const page = useRef<HTMLDivElement>(null);
  // It opens on its title, so a screen reader reads it from the start and Enter presses nothing unread.
  useEffect(() => {
    page.current?.querySelector<HTMLElement>("h1")?.focus({ preventScroll: true });
  }, []);
  return (
    <div ref={page} className="contents">
      <StepFrame
        testId="terms"
        {...termsHeading(x.t, updated)}
        titleId={id}
        foot={
          <div className="ms-auto flex gap-2">
            <Understand />
          </div>
        }
      >
        <TermsBody />
      </StepFrame>
    </div>
  );
}
