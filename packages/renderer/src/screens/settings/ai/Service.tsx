// One AI service whole: how it stands and the way out where it can't answer,
// its account, key or address, and its models.
import { type ReactNode, useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  ExternalLink,
  MoreVertical,
  Plus,
  RefreshCw,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { Radio } from "@base-ui/react/radio";
import { SavedInput } from "@/components/saved-input";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { RadioGroup } from "@/components/ui/radio-group";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { type Action, type AiModel, type AiService, useAiModels } from "@/store";
import { useAct } from "@/view/action";
import type { Unsaved } from "@/view/refused";
import { useRunner } from "@/view/run";
import { UnsavedLine } from "@/view/said";
import { KeyForm } from "./KeyForm";
import { COLOURS, ModelMark, ServiceMark } from "./marks";
import {
  accountOf,
  keyPages,
  notTaken,
  programOf,
  sites,
  useServiceWrite,
  useStanding,
} from "./standing";

const offered = (s: AiService, code: string): Action | undefined =>
  (s.actions as ReadonlyArray<Action>).find((a) => a.code === code);

/** What stands in a service's way, or goes on, with what to do about it. */
function Says({
  title,
  text,
  busy = false,
  children,
}: {
  title: string;
  text?: ReactNode;
  busy?: boolean;
  children?: ReactNode;
}) {
  return (
    <div
      role="status"
      className={cn(
        "flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border px-3 py-2.5",
        !busy && "border-warning/40 bg-warning/8",
      )}
    >
      {busy ? (
        <Spinner className="size-4 shrink-0" />
      ) : (
        <TriangleAlert aria-hidden className="size-4 shrink-0 text-warning" />
      )}
      <div className="min-w-0 flex-1 basis-40">
        <p className="text-sm font-medium">{title}</p>
        {text ? <p className="text-xs text-muted-foreground">{text}</p> : null}
      </div>
      {children ? <div className="flex flex-wrap gap-2">{children}</div> : null}
    </div>
  );
}

const Line = ({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: ReactNode;
  children: ReactNode;
}) => (
  <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2.5">
    <div className="min-w-0 flex-1 basis-40">
      <p className="text-sm font-medium">{label}</p>
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
    {children}
  </div>
);

/**
 * `added`: hears the id of a second account made here, whose page is to open;
 * `removed`: that the person took this one off, so its page goes.
 */
export function Service({
  s,
  added,
  removed,
}: {
  s: AiService;
  added: (id: string) => void;
  removed: () => void;
}) {
  const x = useText();
  const act = useAct();
  const { tell } = useServiceWrite();
  const standing = useStanding();
  const [mailShown, setMailShown] = useState(false);
  const { mail } = accountOf(s);
  const { id } = s.ref;
  const name = s.message;
  const site = sites[programOf(s)] ?? keyPages[id];
  const another = offered(s, "add_account");
  const check = offered(s, "check_service");
  const remove = offered(s, "remove_service");
  const on = s.state !== "off";
  // A button pressed here may go with what it was about: the focus then goes to the heading.
  const page = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const within = useRef(false);
  useEffect(() => {
    if (within.current && document.activeElement === document.body) heading.current?.focus();
  }, [s.state, s.trouble, s.hasKey]);
  return (
    <div
      ref={page}
      className="flex flex-col gap-4 p-4"
      onFocus={() => (within.current = true)}
      onBlur={(e) => {
        within.current =
          e.relatedTarget === null
            ? !e.target.isConnected
            : page.current!.contains(e.relatedTarget);
      }}
    >
      <header className="flex items-center gap-3">
        <ServiceMark s={s} className="size-6" />
        <div className="min-w-0 flex-1">
          <h3 ref={heading} tabIndex={-1} className="truncate text-base font-semibold outline-none">
            {name}
          </h3>
          <p
            aria-live="polite"
            className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground"
          >
            <span>{standing(s)}</span>
            {on && mail !== undefined ? (
              <>
                <span aria-hidden>·</span>
                <Button
                  size="block"
                  variant="link"
                  className="relative min-h-0 rounded-sm border-0 p-0 text-xs text-muted-foreground underline decoration-dotted underline-offset-2 before:absolute before:-inset-x-1 before:-inset-y-1 hover:text-foreground"
                  onClick={() => setMailShown(!mailShown)}
                >
                  {mailShown ? mail : x.t("settings.ai.showEmail")}
                </Button>
              </>
            ) : null}
            {s.version === undefined ? null : (
              <>
                <span aria-hidden>·</span>
                <span className="tabular-nums">
                  {x.t("settings.ai.version", { version: s.version })}
                </span>
              </>
            )}
          </p>
        </div>
        {another || check || site || remove ? (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={x.t("settings.ai.more", { name })}
                />
              }
            >
              <MoreVertical aria-hidden />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-52">
              {another ? (
                <DropdownMenuItem
                  onClick={() =>
                    void act(another).then((r) => {
                      const made = r?.results[0]?.created as { readonly id?: string } | undefined;
                      if (made?.id !== undefined) added(made.id);
                    })
                  }
                >
                  <Plus aria-hidden />
                  {x.t("settings.ai.addAccount")}
                </DropdownMenuItem>
              ) : null}
              {check ? (
                <DropdownMenuItem onClick={() => void act(check)}>
                  <RefreshCw aria-hidden />
                  {x.t("settings.ai.lookAgain")}
                </DropdownMenuItem>
              ) : null}
              {site ? (
                <DropdownMenuItem
                  render={<a href={site} target="_blank" rel="noopener noreferrer" />}
                >
                  <ExternalLink aria-hidden />
                  {x.t(sites[programOf(s)] ? "settings.ai.openSite" : "settings.ai.openKeys")}
                </DropdownMenuItem>
              ) : null}
              {remove ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant="destructive"
                    onClick={() => void act(remove).then((r) => r && removed())}
                  >
                    <Trash2 aria-hidden />
                    {x.t("settings.ai.remove")}
                  </DropdownMenuItem>
                </>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
        <Switch
          checked={on}
          onCheckedChange={(to) => void tell([s], { on: to })}
          aria-label={x.t("settings.ai.use", { name })}
        />
      </header>
      {on ? (
        <>
          <Way s={s} />
          <Set s={s} />
          <Models s={s} />
          {s.kind === "agent" ? <Advanced s={s} /> : null}
        </>
      ) : (
        <p className="text-sm text-muted-foreground">{x.t("settings.ai.offHint")}</p>
      )}
    </div>
  );
}

/** Why it can't answer now and the way out, or what it waits for; nothing while it is ready. */
function Way({ s }: { s: AiService }) {
  const x = useText();
  const act = useAct();
  const { id } = s.ref;
  const name = s.message;
  const site = sites[programOf(s)];
  const say = (key: string) => x.t(`settings.ai.way.${key}`, { name });
  const check = offered(s, "check_service");
  const again = check ? (
    <Button size="sm" variant="outline" onClick={() => void act(check)}>
      {x.t("settings.ai.lookAgain")}
    </Button>
  ) : null;
  const toSite = site ? (
    <Button
      size="sm"
      variant="ghost"
      nativeButton={false}
      render={<a href={site} target="_blank" rel="noopener noreferrer" />}
    >
      <ExternalLink aria-hidden />
      {x.t("settings.ai.getIt", { name })}
    </Button>
  ) : null;
  if (s.state === "checking")
    // One that answered before goes on as it was, beside "Checking…" above.
    return s.offers > 0 ? null : <Says busy title={x.t("settings.ai.standing.checking")} />;
  if (s.state === "signing_in") {
    const stop = offered(s, "stop_signing_in");
    return (
      <Says busy title={say("signingIn")}>
        {stop ? (
          <Button size="sm" variant="ghost" onClick={() => void act(stop)}>
            {x.t("common.cancel")}
          </Button>
        ) : null}
      </Says>
    );
  }
  if (s.state !== "trouble") return null;
  switch (s.trouble) {
    case "signed_out": {
      if (s.kind !== "agent")
        return (
          <Says
            title={say(s.hasKey ? "keyRefused" : "needsKey")}
            text={say(s.hasKey ? "keyRefusedHint" : "needsKeyHint")}
          />
        );
      const signIn = offered(s, "sign_in_service");
      return signIn ? (
        <Says title={say("signIn")} text={say("signInHint")}>
          <Button size="sm" onClick={() => void act(signIn)}>
            {x.t("settings.ai.signIn")}
          </Button>
        </Says>
      ) : (
        <Says title={say("signIn")} text={say("signInThere")}>
          {again}
        </Says>
      );
    }
    case "missing":
      return (
        <Says
          title={say("missing")}
          text={say(s.kind === "computer" ? "missingAppHint" : "missingHint")}
        >
          {toSite}
          {again}
        </Says>
      );
    case "outdated":
      return (
        <Says title={say("outdated")} text={say("outdatedHint")}>
          {toSite}
          {again}
        </Says>
      );
    case "unreachable": {
      const app = s.kind === "computer" && !s.elsewhere;
      return (
        <Says
          title={say(app ? "notRunning" : "noAnswer")}
          text={say(
            app
              ? id === "lmstudio"
                ? "startServer"
                : "openApp"
              : s.kind === "address" || s.elsewhere
                ? "noAnswerAddress"
                : "noAnswerHint",
          )}
        >
          {app ? toSite : null}
          {again}
        </Says>
      );
    }
    case "limit":
      return (
        <Says
          title={say("limit")}
          text={
            s.until === undefined
              ? say("limitHint")
              : x.t("settings.ai.way.limitUntil", { time: x.time(s.until) })
          }
        />
      );
    default:
      return (
        <Says
          title={say("failed")}
          text={say(s.kind === "address" ? "noAnswerAddress" : "failedHint")}
        >
          {again}
        </Says>
      );
  }
}

/** What a person sets of it: its key and its address. A program has its own, so it says whose it asks with. */
function Set({ s }: { s: AiService }) {
  const x = useText();
  const { write } = useServiceWrite();
  const [keying, setKeying] = useState(false);
  const [no, setNo] = useState<Unsaved>();
  // Drawn anew once saved, since what the core keeps may not be what was typed.
  const [round, setRound] = useState(0);
  const change = useRef<HTMLButtonElement>(null);
  const name = s.message;
  if (s.kind === "agent") return <Account s={s} />;
  const refused = s.kind === "key" && s.trouble === "signed_out";
  const typing = keying || refused || (s.kind === "key" && !s.hasKey);
  const page = keyPages[s.ref.id];
  // An app on this computer seldom asks for one.
  const takesKey = s.kind !== "computer" || s.hasKey || s.trouble === "signed_out";
  return (
    <div className="divide-y rounded-lg border">
      {s.kind === "key" ? null : (
        <Line
          label={x.t("settings.ai.address")}
          hint={s.hasKey ? x.t("settings.ai.addressForgets") : undefined}
        >
          <SavedInput
            key={round}
            dir="ltr"
            spellCheck={false}
            className="w-64"
            shown={s.address ?? ""}
            aria-label={x.t("settings.ai.addressOf", { name })}
            aria-invalid={no !== undefined || undefined}
            save={(typed) => {
              const address = typed.trim();
              setNo(undefined);
              // Emptied, an app's own usual one comes back.
              if (address !== s.address)
                void write([s], { address: address === "" ? null : address }).then((why) => {
                  setNo(why);
                  if (why === undefined) setRound((r) => r + 1);
                });
            }}
          />
          {no === undefined ? null : notTaken(no) ? (
            <p role="alert" className="basis-full text-xs text-destructive">
              {x.t("settings.ai.notAddress")}
            </p>
          ) : (
            <UnsavedLine why={no} />
          )}
        </Line>
      )}
      {takesKey ? (
        <Line
          label={x.t("settings.ai.key.name")}
          hint={
            typing && page ? (
              <a
                href={page}
                target="_blank"
                rel="noopener noreferrer"
                className="rounded-sm text-primary underline underline-offset-2 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                {x.t("settings.ai.key.get", { name })}
              </a>
            ) : (
              x.t(s.hasKey || typing ? "settings.ai.key.kept" : "settings.ai.key.maybe")
            )
          }
        >
          {typing ? (
            <KeyForm
              name={name}
              focused={keying}
              anywhere={s.kind === "key"}
              unencrypted={s.unencrypted === true}
              cancel={
                keying
                  ? () => {
                      setKeying(false);
                      requestAnimationFrame(() => change.current?.focus());
                    }
                  : undefined
              }
              save={async (key) => {
                const why = await write([s], { key });
                if (why === undefined) setKeying(false);
                return why;
              }}
            />
          ) : (
            <span className="flex flex-wrap items-center gap-2">
              <Button ref={change} size="sm" variant="outline" onClick={() => setKeying(true)}>
                {x.t(s.hasKey ? "settings.ai.key.replace" : "settings.ai.key.add")}
              </Button>
              {s.hasKey && s.kind !== "key" ? (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => void write([s], { key: null }).then(setNo)}
                >
                  {x.t("settings.ai.key.forget")}
                </Button>
              ) : null}
            </span>
          )}
        </Line>
      ) : null}
    </div>
  );
}

/** Whose account a program answers with, and the ways out of it. */
function Account({ s }: { s: AiService }) {
  const x = useText();
  const { run, dialog } = useRunner(() => {});
  if (s.offers === 0) return null;
  const ways = [
    ["switch_account", "settings.ai.switchAccount"],
    ["sign_out_service", "settings.ai.signOut"],
  ].flatMap(([code, words]) => {
    const a = offered(s, code!);
    return a === undefined ? [] : [[a, x.t(words!)] as const];
  });
  return (
    <div className="rounded-lg border">
      <Line
        label={x.t("settings.ai.accountName")}
        hint={x.t(s.costs ? "settings.ai.accountCosts" : "settings.ai.account", {
          name: s.message,
        })}
      >
        {ways.length === 0 ? null : (
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button size="sm" variant="outline" />}>
              {x.t("settings.ai.manage")}
              <ChevronDown aria-hidden />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {ways.map(([a, words]) => (
                <DropdownMenuItem key={a.code} onClick={() => void run(a)}>
                  {a.confirm ? x.t("common.asksFirst", { label: words }) : words}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </Line>
      {dialog}
    </div>
  );
}

/** How it shows where a model is picked, which few change. */
function Advanced({ s }: { s: AiService }) {
  const x = useText();
  const { tell } = useServiceWrite();
  const colours = [undefined, ...(Object.keys(COLOURS) as ReadonlyArray<keyof typeof COLOURS>)];
  return (
    <Collapsible className="flex flex-col gap-2">
      <CollapsibleTrigger
        render={<Button size="sm" variant="ghost" className="group/adv -ms-3 self-start" />}
      >
        <ChevronRight
          aria-hidden
          className="transition-transform group-aria-expanded/adv:rotate-90 rtl:-scale-x-100"
        />
        {x.t("settings.ai.advanced")}
      </CollapsibleTrigger>
      <CollapsibleContent className="divide-y rounded-lg border">
        <Line label={x.t("settings.ai.name")} hint={x.t("settings.ai.nameHint")}>
          <SavedInput
            className="w-56"
            shown={s.message}
            maxLength={80}
            aria-label={x.t("settings.ai.name")}
            save={(typed) => {
              if (typed.trim() !== s.message) void tell([s], { name: typed.trim() || null });
            }}
          />
        </Line>
        <Line label={x.t("settings.ai.colour")} hint={x.t("settings.ai.colourHint")}>
          <RadioGroup
            aria-label={x.t("settings.ai.colour")}
            className="flex w-auto gap-2"
            value={s.colour ?? "none"}
            onValueChange={(to) => void tell([s], { colour: to === "none" ? null : to })}
          >
            {colours.map((c) => (
              <Radio.Root
                key={c ?? "none"}
                value={c ?? "none"}
                aria-label={x.t(`settings.ai.colours.${c ?? "none"}`)}
                title={x.t(`settings.ai.colours.${c ?? "none"}`)}
                className={cn(
                  "relative size-6 rounded-full border border-field outline-none ring-offset-2 ring-offset-background focus-visible:ring-3 focus-visible:ring-ring/50 data-checked:ring-2 data-checked:ring-primary",
                  c === undefined ? "bg-background" : COLOURS[c],
                )}
              >
                {c === undefined ? (
                  <i
                    aria-hidden
                    className="absolute inset-x-0.5 top-1/2 h-px -rotate-45 bg-muted-foreground"
                  />
                ) : null}
              </Radio.Root>
            ))}
          </RadioGroup>
        </Line>
      </CollapsibleContent>
    </Collapsible>
  );
}

// More than this, and a search and a button to show them all come with them.
const FEW = 6;

/** Its models, to see and to search; one is picked where it is used. */
function Models({ s }: { s: AiService }) {
  const x = useText();
  const [find, setFind] = useState("");
  const [all, setAll] = useState(false);
  const models = useAiModels([s]).get(s.ref.id);
  if (s.offers === 0)
    return s.state === "ready" ? (
      <p className="text-sm text-muted-foreground">
        {x.t(s.kind === "computer" ? "settings.ai.noModelsApp" : "settings.ai.noModels", {
          name: s.message,
        })}
      </p>
    ) : null;
  const q = find.trim().toLowerCase();
  const has = (m: AiModel) => `${m.name} ${m.id}`.toLowerCase().includes(q);
  const found = (models ?? []).filter(has);
  const shown = all || q !== "" ? found : found.slice(0, FEW);
  const many = s.offers > FEW;
  return (
    <section className="flex flex-col gap-2">
      <div>
        <h4 className="text-sm font-semibold">
          {x.t("settings.ai.models")}{" "}
          <span className="font-normal text-muted-foreground tabular-nums">
            {x.number(s.offers)}
          </span>
        </h4>
        <p className="text-xs text-muted-foreground">{x.t("settings.ai.modelsHint")}</p>
      </div>
      {many ? (
        <Input
          type="search"
          className="max-w-60"
          aria-label={x.t("settings.ai.findModel")}
          placeholder={x.t("settings.ai.findModel")}
          value={find}
          onChange={(e) => setFind(e.target.value)}
        />
      ) : null}
      <ul aria-label={x.t("settings.ai.models")}>
        {shown.map((m) => (
          <li key={m.id} className="flex min-h-8 items-center gap-2 text-sm" title={m.id}>
            <ModelMark m={m} of={s} className="size-3.5" />
            <span className="min-w-0 flex-1 truncate">{m.name}</span>
            {m.elsewhere ? (
              <span className="shrink-0 text-xs text-muted-foreground">
                {x.t("settings.ai.inCloud")}
              </span>
            ) : null}
          </li>
        ))}
      </ul>
      {models !== undefined && found.length === 0 ? (
        <p className="text-sm text-muted-foreground">{x.t("settings.ai.noMatch")}</p>
      ) : null}
      {many && q === "" ? (
        <Button size="sm" variant="outline" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? x.t("settings.ai.showFewer") : x.t("settings.ai.showAll", { count: s.offers })}
        </Button>
      ) : null}
    </section>
  );
}
