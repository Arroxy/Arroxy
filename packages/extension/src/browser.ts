// The browser's interface for extensions, as far as this one uses it, in the
// one shape Firefox and Chrome's family share: promises, and a message
// answered through its `reply`.  What only one family has is optional.

export interface Listens<A extends ReadonlyArray<unknown>, R = void> {
  addListener(f: (...args: A) => R): void;
  removeListener(f: (...args: A) => R): void;
}

export interface Tab {
  readonly id?: number;
  readonly windowId: number;
  readonly url?: string;
  readonly title?: string;
  readonly incognito: boolean;
  /** Firefox's name for the tab's container, told only while the extension may read cookies. */
  readonly cookieStoreId?: string;
}
/** A cookie as the browser gives it, as far as it is read. */
export interface Cookie {
  readonly name: string;
  readonly value: string;
  readonly domain: string;
  readonly path: string;
  /** Sent to its very host alone. */
  readonly hostOnly: boolean;
  readonly secure: boolean;
  readonly httpOnly: boolean;
  /** In seconds; none for one that goes with the browser. */
  readonly expirationDate?: number;
  readonly storeId: string;
  /** Kept for its site inside another alone. */
  readonly partitionKey?: unknown;
}

/** Who sent a message, as the browser says it, which no page can forge. */
export interface Sender {
  readonly id?: string;
  readonly url?: string;
  /** Where the page that holds the script is from; its `url` may be a blank page's. */
  readonly origin?: string;
  readonly frameId?: number;
  readonly tab?: Tab;
}

export interface Port {
  readonly name: string;
  readonly sender?: Sender;
  /** Firefox's word for why it closed; Chrome says it in `runtime.lastError`. */
  readonly error?: { readonly message?: string } | null;
  readonly onMessage: Listens<[message: unknown, port: Port]>;
  readonly onDisconnect: Listens<[port: Port]>;
  postMessage(message: unknown): void;
  disconnect(): void;
}

interface Area {
  /** Chrome's family's: who may reach it, where a page's script may by default. */
  setAccessLevel?(how: { readonly accessLevel: "TRUSTED_CONTEXTS" }): Promise<void>;
  get(keys: string | ReadonlyArray<string>): Promise<{ readonly [key: string]: unknown }>;
  set(items: { readonly [key: string]: unknown }): Promise<void>;
  remove(keys: string | ReadonlyArray<string>): Promise<void>;
}

export interface Permissions {
  readonly origins?: ReadonlyArray<string>;
  readonly permissions?: ReadonlyArray<string>;
  /** What the extension may send, which Firefox's family alone asks about and knows. */
  readonly data_collection?: ReadonlyArray<string>;
}

/**
 * A download of the browser's own.  Chrome's family says its size at once, and
 * 0 for one it doesn't know; Firefox's says -1 until the first bytes came.
 */
export interface Item {
  readonly id: number;
  readonly url: string;
  /** After redirects; Firefox's family gives that as `url`. */
  readonly finalUrl?: string;
  readonly referrer?: string | null;
  readonly mime?: string | null;
  /** Empty until the browser chose it, or the person did. */
  readonly filename: string;
  readonly state: "in_progress" | "interrupted" | "complete";
  readonly paused: boolean;
  readonly danger: string;
  readonly incognito: boolean;
  readonly bytesReceived: number;
  readonly totalBytes: number;
  /** What it came to as saved; -1 while that isn't known. */
  readonly fileSize?: number;
  /** Whether a whole one's file is there still, as far as the browser looked. */
  readonly exists?: boolean;
  /** Whether an interrupted one may go on, as far as the browser knows. */
  readonly canResume?: boolean;
  readonly startTime: string;
  /** Why it was interrupted: `USER_CANCELED`, by the person or an extension, which Firefox's family says of a paused one too. */
  readonly error?: string | null;
  readonly byExtensionId?: string;
}
interface ItemChange {
  readonly id: number;
  readonly state?: unknown;
  readonly paused?: { readonly current?: boolean };
  readonly danger?: unknown;
  readonly filename?: unknown;
}

export interface Clicked {
  readonly menuItemId: string | number;
  readonly linkUrl?: string;
  readonly srcUrl?: string;
  /** Not 0 in a frame of the page, whose address `frameUrl` is. */
  readonly frameId?: number;
  readonly frameUrl?: string;
}

export interface Browser {
  readonly runtime: {
    readonly id?: string;
    readonly lastError?: { readonly message?: string } | null;
    getURL(path: string): string;
    getManifest(): { readonly version: string; readonly homepage_url?: string };
    connect(how: { readonly name: string }): Port;
    connectNative(host: string): Port;
    sendMessage(message: unknown): Promise<unknown>;
    readonly onConnect: Listens<[port: Port]>;
    readonly onMessage: Listens<
      [message: unknown, sender: Sender, reply: (answer: unknown) => void],
      boolean
    >;
    readonly onInstalled: Listens<[{ readonly reason: string }]>;
    readonly onStartup: Listens<[]>;
  };
  readonly storage: { readonly local: Area; readonly session: Area };
  readonly tabs: {
    create(how: { readonly url: string }): Promise<Tab>;
    update(id: number, how: { readonly active: boolean }): Promise<Tab>;
    remove(id: number): Promise<void>;
    get(id: number): Promise<Tab>;
    getCurrent(): Promise<Tab | undefined>;
    query(of: {
      readonly active?: boolean;
      readonly currentWindow?: boolean;
      readonly url?: string | ReadonlyArray<string>;
    }): Promise<ReadonlyArray<Tab>>;
    sendMessage(
      tab: number,
      message: unknown,
      to?: { readonly frameId?: number },
    ): Promise<unknown>;
    captureVisibleTab(
      window: number,
      how: { readonly format: "jpeg"; readonly quality: number },
    ): Promise<string>;
    readonly onRemoved: Listens<[tab: number]>;
    readonly onUpdated: Listens<
      [tab: number, change: { readonly status?: string; readonly url?: string }, tab: Tab]
    >;
  };
  readonly windows: {
    create(how: {
      readonly url: string;
      readonly type: "popup";
      readonly width: number;
      readonly height: number;
      readonly incognito?: boolean;
    }): Promise<{ readonly id?: number } | undefined>;
    update(id: number, how: { readonly focused: boolean }): Promise<unknown>;
    readonly onRemoved: Listens<[window: number]>;
  };
  readonly scripting: {
    executeScript(how: {
      readonly target: { readonly tabId: number; readonly frameIds?: ReadonlyArray<number> };
      readonly files: ReadonlyArray<string>;
    }): Promise<unknown>;
    registerContentScripts(
      scripts: ReadonlyArray<{
        readonly id: string;
        readonly js: ReadonlyArray<string>;
        readonly matches: ReadonlyArray<string>;
        readonly runAt: "document_idle";
      }>,
    ): Promise<void>;
    unregisterContentScripts(of?: { readonly ids: ReadonlyArray<string> }): Promise<void>;
  };
  readonly action: {
    setIcon(how: { readonly path: string } | { readonly imageData: ImageData }): Promise<void>;
    setBadgeText(how: { readonly text: string; readonly tabId?: number }): Promise<void>;
    setBadgeBackgroundColor(how: { readonly color: string }): Promise<void>;
    setTitle(how: { readonly title: string }): Promise<void>;
    setBadgeTextColor?(how: { readonly color: string }): Promise<void>;
  };
  readonly contextMenus: {
    create(item: {
      readonly id: string;
      readonly title: string;
      readonly contexts: ReadonlyArray<string>;
    }): unknown;
    removeAll(): Promise<void>;
    readonly onClicked: Listens<[clicked: Clicked, tab?: Tab]>;
  };
  readonly commands: {
    getAll(): Promise<ReadonlyArray<{ readonly name?: string; readonly shortcut?: string }>>;
    /** Firefox's page for shortcuts. */
    openShortcutSettings?(): Promise<void>;
    readonly onCommand: Listens<[command: string, tab?: Tab]>;
  };
  /** There once the person allowed it. */
  readonly cookies?: {
    getAll(of: {
      readonly domain: string;
      readonly storeId: string;
    }): Promise<ReadonlyArray<Cookie>>;
  };
  readonly permissions: {
    request(what: Permissions): Promise<boolean>;
    remove(what: Permissions): Promise<boolean>;
    contains(what: Permissions): Promise<boolean>;
    getAll(): Promise<Permissions>;
    readonly onAdded: Listens<[]>;
    readonly onRemoved: Listens<[]>;
  };
  /**
   * There only once the person allowed it, and in Chrome's family still there,
   * refusing every call, after they took it back.
   */
  readonly downloads?: {
    search(of: { readonly id: number }): Promise<ReadonlyArray<Item>>;
    pause(id: number): Promise<void>;
    resume(id: number): Promise<void>;
    cancel(id: number): Promise<void>;
    erase(of: { readonly id: number }): Promise<unknown>;
    download(what: { readonly url: string }): Promise<number>;
    readonly onCreated: Listens<[item: Item]>;
    readonly onChanged: Listens<[change: ItemChange]>;
  };
  readonly alarms: {
    create(
      name: string,
      when: { readonly delayInMinutes: number } | { readonly periodInMinutes: number },
    ): unknown;
    clear(name: string): Promise<boolean>;
    readonly onAlarm: Listens<[alarm: { readonly name: string }]>;
  };
  readonly extension: { isAllowedIncognitoAccess(): Promise<boolean> };
  readonly i18n: { getUILanguage(): string; getMessage(name: string): string };
  /** Chrome's own way into a component's closed tree. */
  readonly dom?: { openOrClosedShadowRoot?(el: Element): ShadowRoot | null };
}

const all = globalThis as { readonly browser?: Browser; readonly chrome?: Browser };
/** Firefox's family names the interface `browser`; Chrome's, `chrome`. */
export const browser: Browser = (all.browser ?? all.chrome)!;
/** Whether this is one of Chrome's family, by what only Firefox has. */
export const isChromium = (b: Pick<Browser, "runtime"> = browser): boolean =>
  !b.runtime.getURL("").startsWith("moz-extension:");
