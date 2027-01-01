// Settings' AI page, what answers are like: the languages the person reads, how
// long an answer is, and the ready questions over a chat.
import { useRef, useState } from "react";
import { Languages, Plus, TextQuote, X } from "lucide-react";
import { hideWhenEmpty } from "@/components/find";
import { Group, Row } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useText } from "@/i18n";
import { useStore } from "@/store";
import { unsaved, unsavedToast } from "@/view/refused";
import { type Ready, type ReadyOne, useReady, useYours } from "@/view/yours";
import { SettingRow } from "../SettingsScreen";
import { LanguageNames } from "./LanguageNames";

/** What answers are like, in three groups, each there where the core serves its setting. */
export function AnswerSettings() {
  const x = useText();
  const [first] = useYours();
  return (
    <>
      <div className={hideWhenEmpty}>
        <Group
          title={x.t("code.setting.your_languages")}
          hint={x.t("code.setting.your_languagesHint")}
        >
          <SettingRow
            k="your_languages"
            label={x.t("settings.ai.languages.read")}
            icon={<Languages aria-hidden />}
            hint={
              first === undefined
                ? x.t("settings.ai.languages.none")
                : x.t("settings.ai.languages.first", { language: x.name.language(first) })
            }
            control={(set, _value, disabled) => <Yours set={set} disabled={disabled} />}
          />
        </Group>
      </div>
      <div className={hideWhenEmpty}>
        <Group title={x.t("settings.ai.answers")}>
          <SettingRow
            k="answer_length"
            label={x.t("settings.ai.length")}
            icon={<TextQuote aria-hidden />}
            hint={x.t("settings.ai.lengthHint")}
            control={(set, value, disabled) => (
              <ToggleGroup
                value={[String(value)]}
                onValueChange={(v) => v[0] && void set(v[0])}
                size="sm"
                variant="outline"
                disabled={disabled}
                aria-label={x.t("code.setting.answer_length")}
              >
                {lengths.map((l) => (
                  <ToggleGroupItem key={l} value={l}>
                    {x.t(`settings.ai.lengths.${l}`)}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            )}
          />
        </Group>
      </div>
      <ReadyQuestions />
    </>
  );
}
const lengths = ["short", "normal", "detailed"] as const;

function Yours({
  set,
  disabled,
}: {
  set: (v: ReadonlyArray<string> | undefined) => Promise<boolean>;
  disabled: boolean;
}) {
  const x = useText();
  const yours = useYours();
  const [adding, setAdding] = useState(false);
  return (
    <span className="flex flex-wrap items-center justify-end gap-1.5">
      {yours.map((l, n) => {
        const language = x.name.language(l);
        const without = yours.filter((o) => o !== l);
        const says = x.t(`settings.ai.languages.${n === 0 ? "isFirst" : "makeFirst"}`, {
          language,
        });
        return (
          <span key={l} className="flex items-center rounded-full border bg-background">
            <Button
              size="xs"
              variant="ghost"
              className="rounded-full pe-1 aria-disabled:opacity-100"
              aria-label={says}
              title={n === 0 ? undefined : says}
              disabled={disabled || n === 0}
              focusableWhenDisabled
              onClick={() => void set([l, ...without])}
            >
              {language}
            </Button>
            <Button
              size="icon-xs"
              variant="ghost"
              className="rounded-full text-muted-foreground"
              aria-label={x.t("settings.ai.languages.remove", { language })}
              title={x.t("settings.ai.languages.remove", { language })}
              disabled={disabled}
              onClick={() => void set(without)}
            >
              <X aria-hidden />
            </Button>
          </span>
        );
      })}
      <Popover open={adding} onOpenChange={setAdding}>
        <PopoverTrigger render={<Button size="xs" variant="ghost" disabled={disabled} />}>
          <Plus aria-hidden />
          {x.t("settings.ai.languages.add")}
        </PopoverTrigger>
        <PopoverContent
          align="end"
          className="w-72 max-w-[calc(100vw-2rem)] gap-1 p-1"
          aria-label={x.t("choices.languages.search")}
        >
          <LanguageNames
            adding
            pick={(l) => {
              setAdding(false);
              void set([...yours, l]);
            }}
          />
        </PopoverContent>
      </Popover>
    </span>
  );
}

function ReadyQuestions() {
  const x = useText();
  const s = useStore();
  const all = useReady();
  const [adding, setAdding] = useState(false);
  // Of what there is once Undo is pressed, which others may have changed since.
  const putBack = useRef<(q: ReadyOne) => void>(() => {});
  const r = s.settings.find((q) => q.ref.key === "ready_questions");
  if (r === undefined || r.notBuilt !== undefined || all.length === 0) return null;
  // Whether the core took it; else a toast says why not.
  const save = async (now: ReadonlyArray<ReadyOne>) => {
    const own = now.flatMap(({ own: n, name, ask, shown }) =>
      n === undefined ? [] : [{ name, ask, ...(shown ? {} : { off: true as const }) }],
    );
    const value = {
      shown: now.flatMap((q) => (q.own === undefined && q.shown ? [q.key] : [])),
      ...(own.length > 0 && { own }),
    } as Ready;
    const no = await unsaved(
      s.edit([{ ref: r.ref, patch: { value }, revision: r.revision } as never]),
    );
    if (no !== undefined) s.toast(unsavedToast(no));
    return no === undefined;
  };
  putBack.current = (q) => void save([...all, { ...q, own: all.length }]);
  const also = x.t("settings.also.ready_questions");
  return (
    <div className={hideWhenEmpty}>
      <Group title={x.t("code.setting.ready_questions")} hint={x.t("settings.ai.ready.hint")}>
        {all.map((q) => (
          <Row
            key={q.key}
            label={q.name}
            hint={<span dir="auto">{q.ask}</span>}
            also={`${q.ask} ${also}`}
            icon={
              <Checkbox
                aria-label={q.name}
                checked={q.shown}
                onCheckedChange={(shown) =>
                  void save(all.map((o) => (o === q ? { ...q, shown } : o)))
                }
              />
            }
          >
            {q.own === undefined ? undefined : (
              <Button
                size="icon-xs"
                variant="ghost"
                className="text-muted-foreground"
                aria-label={x.t("settings.ai.ready.delete", { name: q.name })}
                title={x.t("settings.ai.ready.delete", { name: q.name })}
                onClick={() =>
                  void save(all.filter((o) => o !== q)).then((gone) => {
                    if (gone)
                      s.toast({
                        key: "settings.ai.ready.deleted",
                        values: { name: q.name },
                        undo: () => putBack.current(q),
                      });
                  })
                }
              >
                <X aria-hidden />
              </Button>
            )}
          </Row>
        ))}
        {adding ? (
          <NewQuestion
            add={async (name, ask) => {
              const key = "new";
              if (await save([...all, { key, name, ask, shown: true, own: all.length }]))
                setAdding(false);
            }}
            cancel={() => setAdding(false)}
          />
        ) : (
          <Row label={x.t("settings.ai.ready.add")} also={also}>
            <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
              <Plus aria-hidden />
              {x.t("settings.ai.ready.save")}
            </Button>
          </Row>
        )}
      </Group>
    </div>
  );
}

function NewQuestion({
  add,
  cancel,
}: {
  add: (name: string, ask: string) => Promise<void>;
  cancel: () => void;
}) {
  const x = useText();
  const [name, setName] = useState("");
  const [ask, setAsk] = useState("");
  return (
    <form
      className="flex flex-col gap-3 px-4 py-3"
      onSubmit={(e) => {
        e.preventDefault();
        void add(name.trim(), ask.trim());
      }}
    >
      <Label className="flex-col items-start gap-1.5">
        {x.t("settings.ai.ready.name")}
        <Input
          autoFocus
          maxLength={40}
          value={name}
          placeholder={x.t("settings.ai.ready.nameExample")}
          onChange={(e) => setName(e.target.value)}
        />
      </Label>
      <Label className="flex-col items-start gap-1.5">
        {x.t("settings.ai.ready.ask")}
        <Textarea
          value={ask}
          placeholder={x.t("settings.ai.ready.askExample")}
          onChange={(e) => setAsk(e.target.value)}
        />
      </Label>
      <span className="flex gap-2">
        <Button type="submit" size="sm" disabled={name.trim() === "" || ask.trim() === ""}>
          {x.t("settings.ai.ready.save")}
        </Button>
        <Button size="sm" variant="ghost" onClick={cancel}>
          {x.t("common.cancel")}
        </Button>
      </span>
    </form>
  );
}
