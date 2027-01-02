// What keeps the person's Telegram bot from working, as a row with the way on.
import { useState } from "react";
import { TriangleAlert } from "lucide-react";
import { botLink } from "@arroxy/client/telegram";
import { Row } from "@/components/page";
import { Button } from "@/components/ui/button";
import { useText } from "@/i18n";
import type { TelegramBot } from "@/store";
import { BotKey, Out } from "./Connect";
import { botElsewhere, BotThere, useBotEdit, useBotWords } from "./Questions";

export function Trouble({ bot }: { bot: TelegramBot }) {
  const x = useText();
  const say = useBotWords();
  const save = useBotEdit(bot);
  const [pasting, setPasting] = useState(false);
  const { trouble } = bot;
  if (trouble === undefined) return null;
  const close = () => setPasting(false);
  return (
    <Row
      label={say(`trouble.${trouble}.title`)}
      hint={say(`trouble.${trouble}.body`)}
      icon={<TriangleAlert aria-hidden className="text-warning" />}
    >
      {trouble === "stopped" ? (
        <Out to={botLink(bot.username ?? "")} primary>
          {x.t("settings.telegram.open")}
        </Out>
      ) : botElsewhere(bot) ? (
        <BotThere bot={bot} />
      ) : trouble !== "key" ? (
        <Button size="sm" onClick={() => void save({ tryNow: true })}>
          {x.t(trouble === "taken" ? "settings.telegram.useHere" : "settings.telegram.tryNow")}
        </Button>
      ) : pasting ? (
        <div className="w-full ps-8">
          <BotKey bot={bot} cancel={close} saved={close} />
        </div>
      ) : (
        <Button size="sm" onClick={() => setPasting(true)}>
          {x.t("settings.telegram.newKey")}
        </Button>
      )}
    </Row>
  );
}
