// A stand-in for the desktop app's shell, for journeys of what only the app
// offers, such as Explore: the app's real preload
// (packages/shell/src/preload.cjs) on a stand-in for Electron, whose main
// process answers each channel the shell's does. It reaches the core as a
// browser window does, through the dev server's same-origin path, and its
// Explore is a page that goes where it's told, drawn nowhere, as are the
// toasts the window has it show over its page. A check reads what the
// window asked of it, sets its state, presses a toast's button or closes it
// as the layer over the page would, and holds its cookies' push
// until it releases or fails it, through `window.standIn`. How its state
// answers each verb is modeled on packages/shell/src/explore.ts. Its file
// manager shows nothing and answers that the file isn't there; its file
// dialog records what it was asked for and answers the paths a check names,
// or a cancel; its Install records
// the tool and answers whether a terminal opened, or refuses, as a check
// says; its command starts removed, and Install and Remove change it, or
// refuse as a check says; its agent host entry runs that command while it
// is installed, else the app's binary, until a check says; its app asks the question a check opens, numbered
// as the app numbers them, and answers Restart, Force stop and Quit, or
// refuses as a check says, recording each, as packages/shell/src/question.ts
// does: Quit closes the open question, whichever it was given for; of the
// open question, Restart answers `restarting`, and Force stop answers as a check says, closing it or, when it
// couldn't end the core, asking it again with why (the same answers in the
// same order, at once, where the app first closes it and asks once the kill
// ended); with none open, Restart and Force stop answer as a check says. It
// names the core where a check points it, and says the download shortcut
// stands as a check says, `off` until then.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type {
  AddedTo,
  AgentApp,
  AgentHost,
  AppQuestion,
  AppResult,
  CommandState,
  FromOutside,
  HotkeyState,
  LoginOff,
  Opens,
  OpensKind,
} from "@arroxy/client/bridge";
import type {
  ExploreCookie,
  ExplorePlace,
  ExploreState,
  ExploreToast,
  ExploreToastEvent,
  ExploreToasts,
  ExploreVerb,
} from "@arroxy/client/explore";
import type { Page } from "playwright";

/** What the stand-in's file dialog picks (none: a cancel), and how its Install answers. */
export type Answer = {
  readonly pick?: string | undefined;
  readonly terminal?: boolean | "refuse";
  /** How the `arroxy` command stands until Install or Remove changes it. */
  readonly command?: CommandState;
  /** Install and Remove of the command: refused with this reason, or carried out (undefined). */
  readonly commandRefused?: string | undefined;
  /** How an agent host starts the MCP server: by the command while it is installed, else on the app's binary, until a check says otherwise. */
  readonly agentHost?: AgentHost;
  /** How Add to an app answers: opened, until a check says otherwise. */
  readonly addedTo?: AddedTo;
  /** Restart to update: refused with this reason, or carried out (undefined). */
  readonly updateRefused?: string | undefined;
  /** Whether this desktop shows the tray icon. */
  readonly tray?: boolean;
  /** What the app's Restart with no question open and its Force stop answer: `restarting` until a check says otherwise. */
  readonly restart?: AppResult;
  readonly forceStop?: AppResult;
  /** The app's Restart, Force stop and Quit: refused with this reason, or answered (undefined). */
  readonly appRefused?: string | undefined;
  /** The app asks this question now, numbered after the last; `null` closes the one open. */
  readonly question?: Omit<AppQuestion, "id"> | null;
  /** Where the core listens for this window, in place of the dev server's path. */
  readonly endpoint?: string;
  /** Whether the system has Arroxy switched off at login, and where it goes on again. */
  readonly loginOff?: LoginOff | undefined;
  /** How the OS holds the download shortcut now, told to the window as the shell tells it. */
  readonly hotkey?: HotkeyState;
  /** Whether the shell answers the window's read of how the shortcut stands: `never` leaves it waiting, `refused` rejects it. */
  readonly hotkeyRead?: "answers" | "never" | "refused";
  /** What the shell answers a Try it with, in place of how the shortcut stands: a portal that refuses answers `refused`. */
  readonly tried?: HotkeyState;
  /** A press of the shortcut while the window tries it, which the shell tells as `caught`. */
  readonly caught?: true;
  /** The cookies Explore's session holds now, names only. */
  readonly cookies?: ReadonlyArray<ExploreCookie>;
  /** Whether the shell answers the window's ask for a picture of Explore's page: `never` leaves it waiting, `refused` rejects it, as Electron's `capturePage` can. */
  readonly shots?: "answers" | "never" | "refused";
  /** The system has the app open this, as a magnet link clicked in a browser. */
  readonly outside?:
    | Exclude<FromOutside, { readonly bytes: Uint8Array }>
    | { readonly _tag: "file"; readonly name: string; readonly bytes: ReadonlyArray<number> };
  /** Who opens magnet links and torrent files; `unsupported`, as in a checkout, until a check says. */
  readonly opens?: { readonly [K in OpensKind]: Opens };
  /** Whether a press on one of its switches leaves it as it was. */
  readonly opensKept?: boolean;
  /** The app's menu opens this place in the window, as Help's Feedback does with `feedback`. */
  readonly menu?: string;
  /** The PNG (base64) the window's own picture answers, in place of the 1x1 one. */
  readonly capture?: string;
  /** The window's own picture: refused with this reason, as Electron's `capturePage` can, or answered (undefined). */
  readonly captureRefused?: string | undefined;
  /** The app's clipboard watch offers a copy of these links, as the shell does once the page listens. */
  readonly copy?: ReadonlyArray<string>;
};

/** What a check reads and drives on the stand-in's Explore. */
type StandIn = {
  readonly places: ReadonlyArray<ExplorePlace>;
  readonly verbs: ReadonlyArray<ExploreVerb>;
  readonly tell: (s: Partial<ExploreState>) => void;
  /** The toasts the window last asked Explore to show over its page, none before it asked. */
  readonly over: () => ReadonlyArray<ExploreToast>;
  /** What the layer over the page tells the window became of a toast. */
  readonly toast: (e: ExploreToastEvent) => void;
  readonly hold: () => void;
  readonly release: (failed?: boolean) => void;
  readonly revealed: ReadonlyArray<string>;
  readonly installs: ReadonlyArray<string>;
  /** The apps the window asked the shell to add Arroxy to, in order. */
  readonly addedTo: ReadonlyArray<AgentApp>;
  /** What the window asked the file dialog for, in order. */
  readonly picks: ReadonlyArray<{
    readonly need: string;
    readonly title: string;
    readonly at?: string;
  }>;
  readonly updates: number;
  /** How many times the window asked for its own picture (`captureWindow`). */
  readonly captures: number;
  /** The app's verbs the window asked for, in order. */
  readonly app: ReadonlyArray<"restart" | "forceStop" | "quit">;
  /** Each pause of the download shortcut the window asked for, in order: whether paused. */
  readonly hotkeyPauses: ReadonlyArray<boolean>;
  /** What the window says the person was asked about, by the ids of `outside`, in order. */
  readonly outsideDone: ReadonlyArray<string>;
  /** How many times the window had the system's page opened where the person chooses an app. */
  readonly chooses: number;
  /** How many times the window asked for the download shortcut as the user's act. */
  readonly hotkeyAsks: number;
  readonly answer: (a: Answer) => void;
};

const preload = readFileSync(
  fileURLToPath(new URL("../../../shell/src/preload.cjs", import.meta.url)),
  "utf8",
);

/**
 * The script a journey's page runs before its own (`addInitScript`): the
 * desktop app's real preload, on a stand-in for Electron whose main process
 * answers each channel the shell's does. A member the window reads that the
 * preload doesn't carry is missing here as in the app, and a channel the
 * stand-in doesn't answer rejects as Electron does.
 */
export const standInScript = () =>
  `(${standInMain.toString()})();\n(function (require) {\n${preload}\n})(globalThis.standInRequire);`;

/** Runs in the page before the preload, so it holds nothing from here. */
function standInMain() {
  type State = ExploreState;
  let state: State = {
    url: "",
    canBack: false,
    canForward: false,
    loading: false,
    adBlock: "on",
    pageZoom: 100,
  };
  // The renderer's listeners on a channel the main process sends on.
  const listening = new Map<string, Set<(event: unknown, ...args: Array<unknown>) => void>>();
  const send = (channel: string, ...args: Array<unknown>) => {
    for (const f of listening.get(channel) ?? []) f({}, ...args);
  };
  const tell = (change: Partial<State>) => {
    state = { ...state, ...change };
    send("arroxy:explore-state", state);
  };
  let jar: Array<ExploreCookie> = [];
  const places: Array<ExplorePlace> = [];
  const verbs: Array<ExploreVerb> = [];
  let shots: "answers" | "never" | "refused" = "answers";
  let over: ExploreToasts | undefined;
  // What the window asked the file manager to show; the shell answers
  // `missing` for a file that isn't there, as every one is to this stand-in.
  const revealed: Array<string> = [];
  // The tools the window asked to install, and what the dialogs answer.
  const installs: Array<string> = [];
  let picked: ReadonlyArray<string> = [];
  const picks: Array<{ need: string; title: string; at?: string }> = [];
  let terminal: boolean | "refuse" = true;
  let command: CommandState = { _tag: "removed" };
  let commandRefused: string | undefined;
  let agentHost: AgentHost | undefined;
  const added: Array<AgentApp> = [];
  let addedTo: AddedTo = { _tag: "opened" };
  // As the shell answers: the command by its path while it is installed,
  // else the app's binary in Node mode.
  const hostOf = (c: CommandState): AgentHost => {
    const [command, args, env] =
      c._tag === "installed"
        ? [c.where, ["mcp"], {}]
        : [
            "/opt/Arroxy/arroxy",
            ["/opt/Arroxy/resources/app/dist/cli.js", "mcp"],
            { ELECTRON_RUN_AS_NODE: "1" },
          ];
    const entry = Object.keys(env).length === 0 ? { command, args } : { command, args, env };
    return {
      _tag: "runs",
      config: JSON.stringify({ mcpServers: { arroxy: entry } }, null, 2),
      line: [command, ...args].join(" "),
      env,
      prompt: `Add Arroxy's MCP server to your MCP settings.\n${JSON.stringify(entry, null, 2)}`,
      onPath: c._tag === "installed" || c._tag === "by_package",
      apps: ["claude", "cursor", "vscode", "vscodium", "lmstudio", "kiro"],
    };
  };
  let updateRefused: string | undefined;
  let tray = true;
  let restart: AppResult = { _tag: "restarting" };
  let forceStop: AppResult = { _tag: "restarting" };
  let endpoint: string | undefined;
  let loginOff: LoginOff | undefined;
  let hotkey: HotkeyState = { _tag: "off" };
  let tried: HotkeyState | undefined;
  let hotkeyRead: "answers" | "never" | "refused" = "answers";
  let appRefused: string | undefined;
  const app: Array<"restart" | "forceStop" | "quit"> = [];
  const hotkeyPauses: Array<boolean> = [];
  const outsideDone: Array<string> = [];
  let outsides = 0;
  let opens: { [K in OpensKind]: Opens } = {
    magnet: { _tag: "unsupported", reason: "checkout" },
    torrent: { _tag: "unsupported", reason: "checkout" },
  };
  let opensKept = false;
  let question: AppQuestion | undefined;
  let numbered = 0;
  const ask = (q: Omit<AppQuestion, "id"> | undefined) => {
    question = q === undefined ? undefined : { ...q, id: ++numbered };
    send("arroxy:app-question", question);
  };
  let capture =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  let captureRefused: string | undefined;
  const standIn = { updates: 0, captures: 0, hotkeyAsks: 0, chooses: 0 };
  let held: Promise<void> | undefined;
  let release: (failed?: boolean) => void = () => {};
  const scheme = location.protocol === "https:" ? "wss:" : "ws:";
  const explore = {
    state: async () => state,
    // Explore's session's cookies, as a test sets them: names only.
    cookies: async () => jar,
    do: async (v: ExploreVerb) => {
      verbs.push(v);
      if (v._tag === "clearData") jar = [];
      if (v._tag === "removeCookies")
        jar = jar.filter(
          (c) =>
            !v.cookies.some((r) => r.name === c.name && r.domain === c.domain && r.path === c.path),
        );
      if (v._tag === "push") await held;
      tell(
        v._tag === "go"
          ? { url: v.url, canBack: true, problem: undefined }
          : v._tag === "signIn"
            ? { url: v.page, signingIn: v.site, problem: undefined }
            : v._tag === "endSignIn"
              ? { signingIn: undefined }
              : v._tag === "reload"
                ? { problem: undefined }
                : v._tag === "adBlock"
                  ? { adBlock: v.on ? "on" : "off" }
                  : v._tag === "pageZoom"
                    ? { pageZoom: v.pageZoom }
                    : {},
      );
    },
    place: async (where: ExplorePlace) => {
      places.push(where);
      // The shell opens the page the first time it shows it.
      if (where._tag === "show" && state.url === "") tell({ url: where.home });
    },
    toasts: async (t: ExploreToasts) => {
      over = t;
    },
    // A plain picture, for the window to show while it covers the page.
    shot: async () => {
      if (shots === "never") return new Promise<undefined>(() => {});
      if (shots === "refused") throw new Error("The page's picture couldn't be taken");
      return state.url === ""
        ? undefined
        : "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='1' height='1'/%3E";
    },
  };
  // Each channel as the shell's main process answers it (main.ts, window.ts).
  const answers: Record<string, (...args: Array<any>) => unknown> = {
    "arroxy:prove": async (proof: unknown) => {
      const r = await fetch("/core/prove", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(proof),
      });
      if (!r.ok) throw new Error(`The dev server refused the proof (${r.status})`);
      return r.json();
    },
    "arroxy:endpoint": async () => endpoint ?? `${scheme}//${location.host}/core/socket`,
    "arroxy:translated": async () => false,
    "arroxy:explore": (op: "state" | "place" | "shot" | "do" | "cookies" | "toasts", arg: never) =>
      explore[op](arg),
    "arroxy:reveal": async (file: string) => {
      revealed.push(file);
      return "missing";
    },
    "arroxy:show-logs": async () => void revealed.push("logs"),
    "arroxy:pick": async (need: string, title: string, at?: string) => {
      picks.push({ need, title, ...(at === undefined ? {} : { at }) });
      return picked;
    },
    "arroxy:install-tool": async (tool: string) => {
      installs.push(tool);
      // The shell refuses when its own read of the queue offers no install.
      if (terminal === "refuse") throw new Error(`No install of ${tool} is offered now`);
      return terminal;
    },
    "arroxy:command": async (
      op: "state" | "install" | "remove" | "host" | "addTo",
      app?: AgentApp,
    ) => {
      if (op === "host") return agentHost ?? hostOf(command);
      if (op === "addTo") return added.push(app!) > 0 && addedTo;
      if (op !== "state" && commandRefused !== undefined) throw new Error(commandRefused);
      if (op === "install") command = { _tag: "installed", where: "/home/user/.local/bin/arroxy" };
      // Remove answers what a terminal finds after it: a package's or
      // another's command stays, without this app's own it shadowed.
      if (op === "remove")
        command =
          (command._tag === "by_package" || command._tag === "elsewhere") &&
          command.left !== undefined
            ? { _tag: command._tag, where: command.where }
            : { _tag: "removed" };
      return command;
    },
    "arroxy:update": async () => {
      standIn.updates++;
      if (updateRefused !== undefined) throw new Error(updateRefused);
    },
    "arroxy:tray": async () => tray,
    "arroxy:playing": async () => {},
    // A plain 1x1 PNG, hand-written; the window re-encodes it as WebP.
    "arroxy:capture": async () => {
      standIn.captures++;
      if (captureRefused !== undefined) throw new Error(captureRefused);
      return Uint8Array.from(atob(capture), (c) => c.charCodeAt(0));
    },
    // Hand-written, in the shape Electron's `process.versions` gives them.
    "arroxy:versions": async () => ({
      electron: "39.2.3",
      chrome: "142.0.7444.175",
      node: "22.21.1",
    }),
    "arroxy:no-graphics": async () => undefined,
    "arroxy:clipboard-listen": async () => {},
    "arroxy:outside-listen": async () => {},
    "arroxy:outside-done": async (id: string) => void outsideDone.push(id),
    "arroxy:opens": async (op: "state" | "set" | "choose", kind?: OpensKind, on?: boolean) => {
      if (op === "state") return opens;
      if (op === "choose") return void standIn.chooses++;
      if (!opensKept) opens = { ...opens, [kind!]: { _tag: "switch", on: on!, back: true } };
      return opens[kind!];
    },
    "arroxy:login-off": async () => loginOff,
    "arroxy:hotkey": async () => {
      if (hotkeyRead === "never") return new Promise<HotkeyState>(() => {});
      if (hotkeyRead === "refused") throw new Error("The shell can't say how the shortcut stands");
      return hotkey;
    },
    "arroxy:hotkey-pause": async (paused: boolean) => void hotkeyPauses.push(paused),
    "arroxy:hotkey-ask": async () => {
      standIn.hotkeyAsks++;
      return hotkey;
    },
    // The shell tells a change of how the shortcut stands, then answers it.
    "arroxy:hotkey-try": async (trying: boolean) => {
      if (trying && tried !== undefined) send("arroxy:hotkey-state", (hotkey = tried));
      return hotkey;
    },
    "arroxy:notifications-test": async () => {},
    "arroxy:notifications-settings": async () => false,
    "arroxy:app": async (verb: "question" | "restart" | "forceStop" | "quit", of?: number) => {
      if (verb === "question") return question;
      app.push(verb);
      if (appRefused !== undefined) throw new Error(appRefused);
      const open = question !== undefined && (of === undefined || of === question.id);
      if (verb === "quit") {
        if (question !== undefined) ask(undefined);
        return undefined;
      }
      if (verb === "restart" && open) {
        ask(undefined);
        return { _tag: "restarting" } as const;
      }
      if (verb === "restart") return restart;
      if (open)
        ask(
          forceStop._tag === "not_killed"
            ? { answers: question!.answers, notKilled: forceStop }
            : undefined,
        );
      return forceStop;
    },
  };
  const electron = {
    contextBridge: {
      exposeInMainWorld: (key: string, api: unknown) => Object.assign(globalThis, { [key]: api }),
    },
    ipcRenderer: {
      // Electron rejects with the main process's error wrapped in its own
      // words, as Electron 45's `ipcRenderer.invoke` words them
      // (lib/renderer/api/ipc-renderer.ts), which the preload strips.
      invoke: async (channel: string, ...args: Array<unknown>) => {
        const answer = answers[channel];
        if (answer === undefined)
          throw new Error(
            `Error invoking remote method '${channel}': Error: No handler registered for '${channel}'`,
          );
        try {
          return await answer(...args);
        } catch (e) {
          throw new Error(`Error invoking remote method '${channel}': ${String(e)}`);
        }
      },
      on: (channel: string, f: (event: unknown, ...args: Array<unknown>) => void) => {
        listening.set(channel, (listening.get(channel) ?? new Set()).add(f));
      },
      removeListener: (channel: string, f: (event: unknown, ...args: Array<unknown>) => void) =>
        void listening.get(channel)?.delete(f),
    },
    // A file dropped here has no path on disk.
    webUtils: { getPathForFile: () => "" },
  };
  Object.assign(globalThis, {
    standInRequire: (name: string) => {
      if (name !== "electron") throw new Error(`The preload loads no module but electron: ${name}`);
      return electron;
    },
    standIn: Object.assign(standIn, {
      places,
      verbs,
      tell,
      over: () => over?.items ?? [],
      toast: (e: ExploreToastEvent) => send("arroxy:explore-toast", e),
      hold: () => {
        held = new Promise<void>((done, fail) => {
          release = (failed) =>
            failed ? fail(new Error("The core didn't take the cookies")) : done();
        });
      },
      release: (failed?: boolean) => release(failed),
      revealed,
      installs,
      addedTo: added,
      picks,
      app,
      hotkeyPauses,
      outsideDone,
      answer: (a: Answer) => {
        if (a.cookies !== undefined) jar = [...a.cookies];
        if ("pick" in a) picked = a.pick === undefined ? [] : [a.pick];
        if (a.terminal !== undefined) terminal = a.terminal;
        if (a.command !== undefined) command = a.command;
        if ("commandRefused" in a) commandRefused = a.commandRefused;
        if (a.agentHost) agentHost = a.agentHost;
        if (a.addedTo !== undefined) addedTo = a.addedTo;
        if ("updateRefused" in a) updateRefused = a.updateRefused;
        if (a.tray !== undefined) tray = a.tray;
        if (a.restart !== undefined) restart = a.restart;
        if (a.forceStop !== undefined) forceStop = a.forceStop;
        if (a.endpoint !== undefined) endpoint = a.endpoint;
        if ("appRefused" in a) appRefused = a.appRefused;
        if ("loginOff" in a) {
          loginOff = a.loginOff;
          send("arroxy:login-applied");
        }
        if (a.hotkey !== undefined) send("arroxy:hotkey-state", (hotkey = a.hotkey));
        if (a.tried !== undefined) tried = a.tried;
        if (a.hotkeyRead !== undefined) hotkeyRead = a.hotkeyRead;
        if (a.caught) send("arroxy:hotkey-caught");
        if (a.copy !== undefined) send("arroxy:clipboard", a.copy);
        if (a.shots !== undefined) shots = a.shots;
        if (a.capture !== undefined) capture = a.capture;
        if ("captureRefused" in a) captureRefused = a.captureRefused;
        if (a.outside !== undefined)
          send("arroxy:outside", {
            id: `outside-${++outsides}`,
            given:
              "bytes" in a.outside
                ? { ...a.outside, bytes: Uint8Array.from(a.outside.bytes) }
                : a.outside,
          });
        if (a.opensKept !== undefined) opensKept = a.opensKept;
        if (a.opens !== undefined) {
          opens = a.opens;
          // As the person comes back from the system's settings.
          window.dispatchEvent(new Event("focus"));
        }
        if (a.menu !== undefined) send("arroxy:menu", a.menu);
        if (a.question !== undefined) ask(a.question ?? undefined);
      },
    }),
  });
}

// Each runs in the page, where the stand-in is `window.standIn`.
type G = { standIn: StandIn };

/** What the window said the person was asked about. */
export const outsideDone = (p: Page) =>
  p.evaluate(() => (globalThis as unknown as G).standIn.outsideDone);
/** How many times the window had the system's page opened where the person chooses an app. */
export const chooses = (p: Page) => p.evaluate(() => (globalThis as unknown as G).standIn.chooses);
/** The toasts the window last asked Explore to show over its page. */
export const toastsOver = (p: Page) =>
  p.evaluate(() => (globalThis as unknown as G).standIn.over());
/** Waits until the window shows a toast saying `text` over Explore's page, and answers it. */
export const toastOver = async (p: Page, text: string) => {
  await p.waitForFunction(
    (t) => (globalThis as unknown as G).standIn.over().some((o) => o.text === t),
    text,
  );
  return (await toastsOver(p)).find((o) => o.text === text)!;
};
/** Holds Explore's next push of its cookies until `release`. */
export const hold = (p: Page) => p.evaluate(() => (globalThis as unknown as G).standIn.hold());
/** Lets a held push through, or fails it. */
export const release = (p: Page, failed = false) =>
  p.evaluate((f) => (globalThis as unknown as G).standIn.release(f), failed);
/** What the window asked of Explore so far: each place's and each verb's tag. */
export const asked = (p: Page) =>
  p.evaluate(() => ({
    places: (globalThis as unknown as G).standIn.places.map((q) => q._tag),
    verbs: (globalThis as unknown as G).standIn.verbs.map((v) => v._tag),
  }));
/** The files and folders the window asked the shell to show, in order. */
export const revealed = (p: Page) =>
  p.evaluate(() => [...(globalThis as unknown as G).standIn.revealed]);
/** Waits until the window last placed Explore's page as `tag`. */
export const placedLast = (p: Page, tag: string) =>
  p.waitForFunction((t) => (globalThis as unknown as G).standIn.places.at(-1)?._tag === t, tag);
/** What the window asked the shell's file dialog for, in order. */
export const picks = (p: Page) => p.evaluate(() => [...(globalThis as unknown as G).standIn.picks]);
/** Sets what the shell's file dialog picks and how its Install answers. */
export const answer = (p: Page, a: Answer) =>
  p.evaluate((x) => (globalThis as unknown as G).standIn.answer(x), a);
/** Waits until the window has asked the shell to restart to update `n` times. */
export const restartedToUpdate = (p: Page, n: number) =>
  p.waitForFunction((k) => (globalThis as unknown as G).standIn.updates === k, n);
