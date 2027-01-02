// Connecting the person's own Telegram bot, in four steps: make it at
// BotFather, paste its key, choose how it works, press Start in it.  The code
// that Start carries is asked for as the last step opens, so the person has all
// of its ten minutes.
import { type ReactNode, useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import { BOT_FATHER, botLink } from "@arroxy/client/telegram";
import { QrCode } from "@t3tools/shared/qrCode";
import { TelegramMark } from "@/components/brand-icons";
import { Group, Row } from "@/components/page";
import { Button, buttonVariants } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { type TelegramBot, useStoreNow } from "@/store";
import { unsaved } from "@/view/refused";
import { KeyForm } from "../ai/KeyForm";
import { botElsewhere, BotThere, QuestionCards, useBotEdit } from "./Questions";
import { Trouble } from "./Trouble";

/** A page or an app of Telegram's, as a button that stays a link. */
export const Out = ({
  to,
  primary = false,
  children,
}: {
  to: string;
  primary?: boolean;
  children: ReactNode;
}) => (
  <a
    className={cn(
      buttonVariants({ variant: primary ? "default" : "outline", size: "sm" }),
      "focus-visible:ring-3",
    )}
    href={to}
    target="_blank"
    rel="noopener noreferrer"
  >
    {children}
  </a>
);

/** The field for the bot's key. */
export function BotKey({
  bot,
  cancel,
  saved,
}: {
  bot: TelegramBot;
  cancel?: () => void;
  saved?: () => void;
}) {
  const now = useStoreNow();
  return (
    <KeyForm
      name="Telegram"
      focused={cancel !== undefined}
      cancel={cancel}
      save={async (key) => {
        const no = await unsaved(now().edit([{ ref: bot.ref, patch: { key } } as never]));
        if (no === undefined) saved?.();
        return no;
      }}
    />
  );
}

const Step = ({ n, now }: { n: number; now: boolean }) => (
  <span
    className={cn(
      "flex size-5! items-center justify-center rounded-full text-xs font-medium tabular-nums",
      now ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground",
    )}
  >
    {n}
  </span>
);

/** `text` as a QR code, black on white in every theme, or a phone's camera may not read it. */
function Qr({ text, label }: { text: string; label: string }) {
  const code = QrCode.encodeText(text, QrCode.Ecc.MEDIUM);
  const quiet = 4; // the margin the standard asks for
  const size = code.size + quiet * 2;
  const dark: Array<string> = [];
  for (let y = 0; y < code.size; y++)
    for (let x = 0; x < code.size; x++)
      if (code.getModule(x, y)) dark.push(`M${x + quiet} ${y + quiet}h1v1h-1z`);
  return (
    <svg
      viewBox={`0 0 ${size} ${size}`}
      shapeRendering="crispEdges"
      className="size-36 shrink-0 rounded-md border bg-white"
      role="img"
      aria-label={label}
    >
      <path fill="#000" d={dark.join("")} />
    </svg>
  );
}

/** Whether `until` has passed, known as it does. */
function usePassed(until: string | undefined): boolean {
  const [now, setNow] = useState(Date.now);
  const left = until === undefined ? 0 : Date.parse(until) - now;
  useEffect(() => {
    if (left <= 0) return;
    const t = setTimeout(() => setNow(Date.now()), left);
    return () => clearTimeout(t);
  }, [left]);
  return left <= 0;
}

/** The last step: the ways to press Start, and that it is waited for. */
function Start({ bot }: { bot: TelegramBot }) {
  const x = useText();
  const save = useBotEdit(bot);
  const passed = usePassed(bot.code?.until);
  const { username = "", code } = bot;
  if (code === undefined || passed)
    return (
      <div className="flex w-full flex-wrap items-center gap-3 ps-8">
        <Button size="sm" onClick={() => void save({ newCode: true })}>
          {x.t("settings.telegram.start.again")}
        </Button>
        <span role="status" className="text-xs text-muted-foreground">
          {x.t("settings.telegram.start.passed")}
        </span>
      </div>
    );
  return (
    <div className="flex w-full flex-wrap items-center gap-4 ps-8">
      <Qr text={botLink(username, code.code)} label={x.t("settings.telegram.start.qr")} />
      <div className="flex min-w-48 flex-1 flex-col items-start gap-2 text-xs text-muted-foreground">
        <Out to={botLink(username, code.code)} primary>
          <TelegramMark aria-hidden />
          {x.t("settings.telegram.openNamed", { name: `@${username}` })}
        </Out>
        <span>
          {x.t("settings.telegram.start.orSend")}{" "}
          <code
            dir="ltr"
            className="rounded-sm bg-muted px-1 font-mono text-foreground select-all"
          >{`/start ${code.code}`}</code>
        </span>
        <span role="status" className="flex items-center gap-1.5">
          <Spinner className="size-3" />
          {x.t("settings.telegram.start.waiting")}
        </span>
      </div>
    </div>
  );
}

export function Connect({ bot }: { bot: TelegramBot }) {
  const x = useText();
  const save = useBotEdit(bot);
  const [chosen, setChosen] = useState(false);
  const keyed = bot.state !== "none";
  // Another bot is asked about anew.
  useEffect(() => setChosen(false), [bot.username]);
  const starting = keyed && chosen;
  return (
    <>
      <Group title={x.t("settings.telegram.connect")} hint={x.t("settings.telegram.connectHint")}>
        <Row
          label={x.t("settings.telegram.make")}
          hint={x.t("settings.telegram.makeHint")}
          also={x.t("settings.also.telegram")}
          icon={<Step n={1} now={!keyed} />}
        >
          <Out to={BOT_FATHER}>
            {x.t("settings.telegram.botFather")}
            <ExternalLink aria-hidden />
          </Out>
        </Row>
        <Row
          label={x.t("settings.telegram.key")}
          hint={
            keyed
              ? x.t("settings.telegram.keyKept", { name: `@${bot.username}` })
              : x.t("settings.telegram.keyHint")
          }
          icon={<Step n={2} now={!keyed} />}
        >
          {botElsewhere(bot) ? (
            <BotThere bot={bot} />
          ) : keyed ? (
            <Button size="sm" variant="outline" onClick={() => void save({ disconnect: true })}>
              {x.t("settings.telegram.change")}
            </Button>
          ) : (
            <div className="w-full ps-8">
              <BotKey bot={bot} />
            </div>
          )}
        </Row>
        <div className="@container/ask">
          <Row
            label={x.t("settings.telegram.choose")}
            hint={x.t(starting ? "settings.telegram.chosen" : "settings.telegram.chooseHint")}
            icon={<Step n={3} now={keyed && !chosen} />}
          >
            {!keyed ? undefined : chosen ? (
              <Button size="sm" variant="outline" onClick={() => setChosen(false)}>
                {x.t("settings.telegram.change")}
              </Button>
            ) : (
              <div className="flex w-full flex-col gap-5 ps-8">
                <QuestionCards bot={bot} />
                <div hidden={botElsewhere(bot)} className="flex flex-wrap items-center gap-3">
                  <Button
                    size="sm"
                    onClick={() =>
                      void save({ newCode: true }).then((r) => r !== undefined && setChosen(true))
                    }
                  >
                    {x.t("settings.telegram.next")}
                  </Button>
                  <span className="text-xs text-muted-foreground">
                    {x.t("settings.telegram.anyTime")}
                  </span>
                </div>
              </div>
            )}
          </Row>
        </div>
        <Row
          label={x.t("settings.telegram.start.title")}
          hint={x.t(starting ? "settings.telegram.start.how" : "settings.telegram.start.why")}
          icon={<Step n={4} now={starting} />}
        >
          {starting ? <Start bot={bot} /> : undefined}
        </Row>
        <Trouble bot={bot} />
      </Group>
      <p className="px-1 text-xs text-muted-foreground">{x.t("settings.telegram.reads")}</p>
    </>
  );
}
