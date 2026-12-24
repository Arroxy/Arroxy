// The sidebar's card for the core's ask: feedback at milestones of
// finished downloads, then a star on GitHub. It stands above the sidebar's
// own entries while the sidebar is open, framed and with the mascot or a star
// so it reads as the core speaking, never as one more entry; collapsed, the
// queue's notice line says it instead (`useAskPlace`).
import { CodedText } from "@/components/coded";
import { ActionIcon } from "@/components/action-icon";
import { NoticeIcon } from "@/components/notice";
import { Button } from "@/components/ui/button";
import { useText } from "@/i18n";
import { useStore } from "@/store";
import { useAct, useActionText } from "@/view/action";
import { isAsk, useAskPlace } from "@/view/asks";

export function SidebarAsk() {
  const x = useText();
  const s = useStore();
  const place = useAskPlace();
  const act = useAct();
  const label = useActionText();
  const n = s.queue.notices.find(isAsk);
  if (n === undefined || place !== "card") return null;
  return (
    <section
      data-ground="box"
      className="mx-1 mb-1 flex flex-col gap-2 rounded-lg border bg-background p-2 text-xs"
    >
      <div className="flex items-start gap-2">
        <NoticeIcon code={n.code} className={n.code === "star_ask" ? "mt-0.5 size-5" : "size-8"} />
        <p className="min-w-0 flex-1">
          <bdi dir={x.dir}>
            <CodedText kind="notice" c={n} />
          </bdi>
        </p>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {n.actions.map((a) => (
          <Button key={a.code} size="xs" variant="outline" onClick={() => void act(a)}>
            <ActionIcon code={a.code} />
            {label(a)}
          </Button>
        ))}
      </div>
    </section>
  );
}
