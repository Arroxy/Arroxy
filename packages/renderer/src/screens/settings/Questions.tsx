// The questions that may stop asking (view/asking.ts), each with its switch,
// and one button that turns them all back on.
import { Group, Row } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useText } from "@/i18n";
import { questions, setAsks, useAsks } from "@/view/asking";
import { useVoting } from "@/view/votes";

export function Questions() {
  const x = useText();
  const asks = useAsks();
  const voting = useVoting();
  const asked = questions.filter((q) => q !== "vote" || voting);
  return (
    <Group title={x.t("settings.asks.title")} hint={x.t("settings.asks.hint")}>
      {asked.map((q) => (
        <Row
          key={q}
          label={x.t(`settings.asks.${q}`)}
          hint={x.t(`settings.asks.${q}Hint`)}
          also={x.t("settings.also.asks")}
        >
          <Switch
            checked={asks(q)}
            onCheckedChange={(on) => setAsks(q, on)}
            aria-label={x.t(`settings.asks.${q}`)}
          />
        </Row>
      ))}
      <Row
        label={x.t("settings.asks.all")}
        hint={x.t("settings.asks.always")}
        also={x.t("settings.also.asks")}
      >
        <Button
          size="sm"
          variant="outline"
          // Pressed by a key, it keeps the focus.
          focusableWhenDisabled
          disabled={asked.every(asks)}
          onClick={() => asked.forEach((q) => setAsks(q, true))}
        >
          {x.t("settings.asks.allButton")}
        </Button>
      </Row>
    </Group>
  );
}
