// How the person's Telegram bot works for them: the questions the bot's own
// /settings asks too, in the same words (the client package's
// telegram.ts), as cards to choose from while connecting and as rows after.
import { useId } from "react";
import { BellRing, Hand, type LucideIcon, MessageSquareX, Moon } from "lucide-react";
import {
  botAnswer,
  botAnswered,
  type BotQuestion,
  botQuestionNames,
  botQuestions,
  botSays,
  hourText,
} from "@arroxy/client/telegram";
import { codeKey } from "@arroxy/client/text";
import { Row } from "@/components/page";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import type { TelegramBot } from "@/store";
import { useEdit } from "@/view/edit";

/** The chat's own words, by their key in the catalog's `telegram`. */
export function useBotWords() {
  const x = useText();
  return (key: string, values: Record<string, unknown> = {}): string =>
    x.t(codeKey("telegram", key), values);
}
/** Changes the bot; a toast says why where the core refuses. */
export function useBotEdit(bot: TelegramBot) {
  const edit = useEdit();
  return (patch: object) => edit([{ ref: bot.ref, patch } as never]);
}

const icons: { readonly [Q in BotQuestion]: LucideIcon } = {
  asksFirst: Hand,
  about: BellRing,
  progress: MessageSquareX,
  night: Moon,
};

/** Another device than the core's own computer, which may set how the bot works but not connect or disconnect it. */
export const botElsewhere = (bot: TelegramBot): boolean =>
  bot.state !== "none" && !bot.actions.some((a) => a.code === "disconnect_telegram");
/** Says so, where that is the case. */
export function BotThere({ bot }: { bot: TelegramBot }) {
  const x = useText();
  return botElsewhere(bot) ? (
    <span className="text-xs text-muted-foreground">{x.t("settings.telegram.there")}</span>
  ) : null;
}

/** Between which hours its messages come without a sound. */
function Hours({ bot }: { bot: TelegramBot }) {
  const x = useText();
  const save = useBotEdit(bot);
  const pick = (end: "from" | "to") => {
    const name = x.t(`settings.telegram.night.${end}`);
    return (
      <span className="flex items-center gap-2">
        <span aria-hidden>{name}</span>
        <Select
          value={bot.night[end]}
          onValueChange={(h) => void save({ night: { ...bot.night, [end]: h } })}
        >
          <SelectTrigger size="sm" aria-label={name}>
            <SelectValue>{hourText(x.lang, bot.night[end])}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {Array.from({ length: 24 }, (_, h) => (
              <SelectItem key={h} value={h}>
                {hourText(x.lang, h)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </span>
    );
  };
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground tabular-nums">
      {pick("from")}
      {pick("to")}
    </div>
  );
}

/** One question with its answers in full, each a card. */
function Cards({ bot, q }: { bot: TelegramBot; q: BotQuestion }) {
  const say = useBotWords();
  const save = useBotEdit(bot);
  const title = useId();
  const now = botAnswer(bot, q);
  const says = botSays(q);
  return (
    <div className="flex flex-col gap-2">
      <div>
        <p id={title} className="text-sm font-medium">
          {say(`${q}.title`)}
        </p>
        {says === undefined ? null : <p className="text-xs text-muted-foreground">{say(says)}</p>}
      </div>
      <RadioGroup
        value={now}
        onValueChange={(v) => void save(botAnswered(bot, q, String(v)))}
        aria-labelledby={title}
        className="gap-2 @lg/ask:grid-cols-2"
      >
        {botQuestions[q].map((a) => {
          const more = botSays(q, a);
          return (
            <Label
              row
              key={a}
              className={cn(
                "cursor-pointer items-start gap-2.5 rounded-lg border p-3",
                a === now ? "border-primary bg-primary/5" : "hover:bg-muted/50",
              )}
            >
              <RadioGroupItem value={a} className="mt-0.5" />
              <span className="min-w-0">
                <span className="block text-sm font-medium">{say(`${q}.${a}`)}</span>
                {more === undefined ? null : (
                  <span className="block text-xs text-muted-foreground">{say(more)}</span>
                )}
              </span>
            </Label>
          );
        })}
      </RadioGroup>
      {q === "night" && bot.night.on ? <Hours bot={bot} /> : null}
    </div>
  );
}
/** Those that matter before the first download, while connecting. */
export const QuestionCards = ({ bot }: { bot: TelegramBot }) =>
  (["asksFirst", "about", "night"] as const).map((q) => <Cards key={q} bot={bot} q={q} />);

/** All of them, each a settings row. */
export function QuestionRows({ bot }: { bot: TelegramBot }) {
  const say = useBotWords();
  const save = useBotEdit(bot);
  return botQuestionNames.map((q) => {
    const Icon = icons[q];
    const now = botAnswer(bot, q);
    const title = say(`${q}.title`);
    const says = botSays(q, now) ?? botSays(q);
    return (
      <Row
        key={q}
        label={title}
        hint={says === undefined ? undefined : say(says)}
        values={botQuestions[q].map((a) => say(`${q}.${a}`))}
        icon={<Icon aria-hidden />}
      >
        <Select value={now} onValueChange={(v) => void save(botAnswered(bot, q, String(v)))}>
          <SelectTrigger size="sm" className="min-w-52" aria-label={title}>
            <SelectValue>{say(`${q}.${now}`)}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {botQuestions[q].map((a) => (
              <SelectItem key={a} value={a}>
                {say(`${q}.${a}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {q === "night" && bot.night.on ? (
          <div className="flex basis-full justify-end">
            <Hours bot={bot} />
          </div>
        ) : null}
      </Row>
    );
  });
}
