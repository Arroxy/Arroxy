// The whole background in a made-up browser (browser.ts): what the person
// chose reaches the pages that are open, and what a private window leaves.

import { expect, it, onTestFinished, vi } from "vitest";
import { type Answers, openBrowser } from "./browser.ts";

const SITE = "kites.example";
const PAGE = `https://${SITE}/`;
const VIDEO = `${PAGE}watch/1`;
const EVERY = "*://*/*";
const thing = { link: VIDEO, title: "A kite over the bay", kind: "video" as const };
const added: Answers = { add: () => ({ tasks: [{ ref: { _tag: "task", id: "t1" }, input: 0 }] }) };
/** What was asked of Arroxy to download, without the look-ups for a menu's sizes. */
const downloads = (b: Browser) =>
  b.calls
    .filter((c) => c.call === "add")
    .map((c) => c.payload)
    .filter((p) => !(p["facts"] as { readonly lookUp?: true }).lookUp);

const open = async (core: Answers = {}) => {
  const b = await openBrowser(core);
  onTestFinished(() => void vi.unstubAllGlobals());
  return b;
};
type Browser = Awaited<ReturnType<typeof open>>;
type Button = Awaited<ReturnType<typeof button>>;
/** Turns the button on for every site, as the first page does. */
const everywhere = async (b: Browser) => {
  b.permit(EVERY);
  const popup = b.popup();
  await vi.waitFor(() => expect(popup.told().settings).toBeDefined());
  popup.ask({ is: "set", settings: { where: "all" } });
  await vi.waitFor(() => expect(b.disk()).toContain('"all"'));
  popup.leave();
};
/** The button beside the page's video, and what hangs from it as `part` is pressed. */
const button = async (b: Browser, tab: number, url: string, incognito = false) => {
  const page = await b.page(tab, url, incognito);
  await vi.waitFor(() => expect(page.may()).not.toBe(false));
  const stand = { is: "stand", at: 1, pointed: false, dark: false, small: false };
  const stood = await page.say({ ...stand, thing });
  const pill = b.frame(tab, String(stood["frame"]));
  await vi.waitFor(() => expect(pill.told().mark).toBeDefined());
  const hang = async (what: "menu" | "hide") => {
    const was = page.menu();
    pill.ask({ is: "hang", what });
    await vi.waitFor(() => expect(page.menu()).not.toBe(was));
    const frame = b.frame(tab, page.menu()!);
    await vi.waitFor(() => expect(frame.told().kind).toBe(what));
    return frame;
  };
  /** Takes the button away by its menu; the card that says so, with its Undo. */
  const hide = async (where: "site" | "all") => {
    const was = page.card();
    (await hang("hide")).ask({ is: "hide", where });
    await vi.waitFor(() => expect(page.card()).not.toBe(was));
    const card = b.frame(tab, page.card()!);
    await vi.waitFor(() => expect(card.told().note).toBeDefined());
    const { id } = card.told().note!;
    return { ...card, undo: () => card.ask({ is: "way", of: id, way: 0 }) };
  };
  return { page, pill, hang, hide };
};

it("the button goes from the pages open now as it is turned off everywhere, and as the browser's permission is taken back", async () => {
  const b = await open();
  await everywhere(b);
  const { page, hang } = await button(b, 1, PAGE);
  (await hang("hide")).ask({ is: "hide", where: "all" });
  await vi.waitFor(() => expect(page.may()).toBe(false));
  await everywhere(b);
  await vi.waitFor(() => expect(page.may()).toBe(true));
  b.takeBack(EVERY);
  await vi.waitFor(() => expect(page.may()).toBe(false));
});

it("Undo brings back exactly what was there, with what the browser allows, and nothing that another tab hid", async () => {
  const b = await open();
  const KEPT = [SITE, "stars.example"];
  const allowed = KEPT.map((x) => `*://*.${x}/*`);
  b.permit(...allowed);
  const popup = b.popup();
  await vi.waitFor(() => expect(popup.told().settings).toBeDefined());
  popup.ask({ is: "set", settings: { where: "picked", sites: KEPT } });
  await vi.waitFor(() => expect(b.disk()).toContain("stars"));
  const [one, two] = [
    await button(b, 1, PAGE),
    await button(b, 2, "https://stars.example/"),
  ] as const;
  const before = b.disk();
  for (const where of ["all", "site"] as const) {
    const card = await one.hide(where);
    await vi.waitFor(() => expect(one.page.may()).toBe(false));
    const other = where === "site" ? await two.hide("site") : undefined;
    card.undo();
    await vi.waitFor(() => expect(one.page.may()).toBe(true));
    expect(b.permitted()).toEqual(allowed);
    expect(two.page.may()).toBe(other === undefined);
    other?.undo();
    // The question of when it shows was asked of nobody, and is no more answered than it was.
    await vi.waitFor(() => expect(b.disk()).toBe(before));
  }
  // Once the card is gone nothing needs the permission; what was picked is kept, and asked for again.
  (await one.hide("all")).leave();
  await vi.waitFor(() => expect(b.permitted()).toEqual([]));
  popup.ask({ is: "set", settings: { where: "picked" } });
  await vi.waitFor(() => expect(popup.told().shut).toEqual(KEPT));
  expect(one.page.may()).toBe(false);
  b.permit(allowed[0]!);
  await vi.waitFor(() => expect(one.page.may()).toBe(true));
  await vi.waitFor(() => expect(popup.told().shut).toEqual(["stars.example"]));
});

it.each([false, true])(
  "Undo changes nothing once something else was chosen (private window: %s)",
  async (incognito) => {
    const b = await open();
    await everywhere(b);
    const { page, hide } = await button(b, 1, PAGE, incognito);
    const card = await hide("all");
    await vi.waitFor(() => expect(page.may()).toBe(false));
    const popup = b.popup();
    await vi.waitFor(() => expect(popup.told().privately).toBe(incognito));
    popup.ask({ is: "set", settings: { where: "picked", sites: ["stars.example"] } });
    await vi.waitFor(() => expect(popup.told().settings?.where).toBe("picked"));
    card.undo();
    await vi.waitFor(() => expect(page.closed()).toBe(true));
    popup.ask({ is: "set", settings: { show: "always" } });
    await vi.waitFor(() => expect(popup.told().settings?.show).toBe("always"));
    expect(popup.told().settings?.where).toBe("picked");
  },
);

it("the browser's permission goes with the button, though the browser is quit while a card could still bring it back", async () => {
  const b = await open();
  await everywhere(b);
  const { hide } = await button(b, 1, PAGE);
  await hide("all");
  expect(b.permitted()).toEqual([EVERY]);
  const next = await b.restart();
  await vi.waitFor(() => expect(next.permitted()).toEqual([]));
});

it("nothing chosen or downloaded in a private window reaches the disk, and nothing of it is left once its tab is closed", async () => {
  const b = await open(added);
  await everywhere(b);
  const before = b.disk();
  const { page, hang } = await button(b, 1, PAGE, true);
  // A download with a profile, from the page and from a window of ours.
  (await hang("menu")).ask({ is: "take", profile: "builtin.audio" });
  const popup = b.popup();
  await vi.waitFor(() => expect(popup.told().privately).toBe(true));
  popup.ask({ is: "window", pick: { title: "Kites", things: [thing] } });
  await vi.waitFor(() => expect(b.memory()).toContain("Kites"));
  const window = b.window();
  await vi.waitFor(() => expect(window.told().pick).toBeDefined());
  window.ask({ is: "take", things: [thing], profile: "builtin.audio" });
  await vi.waitFor(() => expect(b.calls.filter((c) => c.call === "add")).toHaveLength(2));
  for (const c of b.calls.filter((x) => x.call === "add")) {
    expect(c.payload["facts"]).toMatchObject({ privately: true });
    expect(c.payload["facts"]).not.toHaveProperty("place");
  }
  // Each way to say where the button stands.
  popup.ask({ is: "set", settings: { where: "picked", sites: [SITE], hidden: [] } });
  (await hang("hide")).ask({ is: "hide", where: "video" });
  (await hang("hide")).ask({ is: "hide", where: "site" });
  await vi.waitFor(() => expect(page.may()).toBe(false));
  (await hang("hide")).ask({ is: "hide", where: "all" });
  await vi.waitFor(() => expect(b.memory()).toContain('"off"'));
  expect(b.disk()).toBe(before);
  // One pressed as the tab closes is still that tab's.
  b.click(1, { menuItemId: "link", linkUrl: `${PAGE}watch/2` });
  b.close(1);
  await vi.waitFor(() => expect(downloads(b)).toHaveLength(3));
  await vi.waitFor(() => expect(b.memory()).not.toContain(SITE));
  expect(b.disk()).toBe(before);
});

it("a press in a site's page asks for one video or nothing, whatever its script calls the thing, by the button, its menu and the browser's own", async () => {
  const b = await open(added);
  await everywhere(b);
  const page = await b.page(1, PAGE);
  const stand = { is: "stand", at: 1, pointed: false, dark: false, small: false };
  const stood = await page.say({ ...stand, thing: { ...thing, kind: "file" } });
  const pill = b.frame(1, String(stood["frame"]));
  await vi.waitFor(() => expect(pill.told().mark).toEqual({ is: "new" }));
  // Its words no longer hold: it does nothing.
  pill.ask({ is: "press", said: "failed" });
  pill.ask({ is: "hang", what: "menu" });
  await vi.waitFor(() => expect(page.menu()).toBeDefined());
  const menu = b.frame(1, page.menu()!);
  await vi.waitFor(() => expect(menu.told().kind).toBe("menu"));
  expect(downloads(b)).toEqual([]);
  menu.ask({ is: "take" });
  await vi.waitFor(() => expect(downloads(b)).toHaveLength(1));
  b.click(1, { menuItemId: "video", srcUrl: "blob:x" });
  await vi.waitFor(() => expect(downloads(b)).toHaveLength(2));
  const other = { ...thing, link: `${PAGE}watch/2`, kind: "file" };
  const next = await page.say({ ...stand, at: 2, thing: other });
  const second = b.frame(1, String(next["frame"]));
  await vi.waitFor(() => expect(second.told().mark).toEqual({ is: "new" }));
  second.ask({ is: "press", said: "new" });
  await vi.waitFor(() => expect(downloads(b)).toHaveLength(3));
  const place = expect.stringMatching(/^[\w.-]{16,128}$/);
  expect(downloads(b).map((p) => p["facts"])).toEqual(
    Array.from({ length: 3 }, () => expect.objectContaining({ oneVideo: true, place })),
  );
});

it("the toolbar's window says of each video it lists that Arroxy has it, though no button was pointed at and its site hasn't answered yet", async () => {
  const other = { ...thing, link: `${PAGE}watch/2` };
  const b = await open({
    page: () => ({ title: "Kites", things: [thing, other] }),
    plan: (p) =>
      p["light"] === true
        ? { inputs: [{ verdict: { _tag: "in_downloads" } }] }
        : new Promise(() => {}),
  });
  await b.page(1, PAGE);
  const popup = b.popup();
  await vi.waitFor(() =>
    expect(popup.told().marks).toEqual({ [VIDEO]: { is: "there" }, [other.link]: { is: "there" } }),
  );
});

it("the toolbar's window left open lists a download that is added and has to wait", async () => {
  const waits = {
    ref: { _tag: "task", id: "t1" },
    revision: "1",
    input: { url: VIDEO },
    state: { _tag: "queued" },
    steps: [],
    name: "A kite over the bay",
  };
  let queued: ReadonlyArray<object> = [];
  const b = await open({
    add: (p) => {
      queued = [waits];
      return added["add"]!(p);
    },
    find: ({ of }) => ({
      records: JSON.stringify(of).includes('"queued"') ? queued : [],
      total: queued.length,
    }),
    watch: ({ of }) =>
      JSON.stringify(of).includes("t1") ? [{ _tag: "record", record: waits }] : [],
  });
  await everywhere(b);
  const { pill } = await button(b, 1, PAGE);
  const popup = b.popup();
  const asked = () => b.calls.filter((c) => JSON.stringify(c.payload).includes('"queued"'));
  await vi.waitFor(() => expect(asked()).not.toEqual([]));
  await vi.waitFor(() => expect(popup.told().downloads?.rows).toEqual([]));
  pill.ask({ is: "press", said: "new" });
  await vi.waitFor(() =>
    expect(popup.told().downloads?.rows.map((r) => r.title)).toEqual(["A kite over the bay"]),
  );
});

it("a link pressed in the browser's own menu is asked for as it is, so a file is downloaded at once", async () => {
  const b = await open(added);
  await everywhere(b);
  await b.page(1, PAGE);
  b.click(1, { menuItemId: "link", linkUrl: `${PAGE}kites?id=7` });
  await vi.waitFor(() => expect(downloads(b)).toHaveLength(1));
  expect(downloads(b)[0]?.["facts"]).toEqual({
    page: PAGE,
    place: expect.any(String),
    life: expect.any(String),
    order: expect.any(Number),
  });
});

it("what is downloaded from a private window is listed in its own tab alone", async () => {
  const active = [
    { id: "t1", name: "Mine" },
    { id: "t2", name: "Another browser's" },
  ].map(({ id, name }) => ({
    ref: { _tag: "task", id },
    revision: "1",
    input: { url: VIDEO },
    state: { _tag: "running" },
    steps: [],
    name,
    privately: true,
  }));
  const open_ = { ref: { _tag: "task", id: "t3" }, name: "An ordinary one" };
  const all = [...active, { ...active[0], ...open_, privately: undefined }];
  const watch = () => all.map((record) => ({ _tag: "record", record }));
  const b = await open({ ...added, watch });
  await everywhere(b);
  const { page, pill } = await button(b, 1, PAGE, true);
  pill.ask({ is: "press", said: "new" });
  await vi.waitFor(() => expect(downloads(b)).toHaveLength(1));
  expect(downloads(b)[0]?.["facts"]).toMatchObject({ privately: true });
  await vi.waitFor(() => expect(page.card()).toBeDefined());
  /** What the toolbar's window lists over the tab opened last. */
  const listed = async () => {
    const popup = b.popup();
    await vi.waitFor(() => expect(popup.told().downloads?.rows.length).toBeGreaterThan(0));
    popup.leave();
    return popup.told().downloads?.rows.map((r) => r.title);
  };
  expect((await listed())?.toSorted()).toEqual(["An ordinary one", "Mine"]);
  await b.page(2, PAGE);
  expect(await listed()).toEqual(["An ordinary one"]);
});

it("the word after a press names what Arroxy is downloading, whatever the page called it, with Cancel beside it", async () => {
  const ref = { _tag: "task", id: "t1" };
  const record = {
    ref,
    revision: "1",
    input: { url: VIDEO },
    state: { _tag: "running" },
    steps: [],
    name: "Another film",
    summary: { title: "Another film" },
  };
  const b = await open({ ...added, watch: () => [{ _tag: "record", record }] });
  await everywhere(b);
  const { page, pill } = await button(b, 1, PAGE);
  pill.ask({ is: "press", said: "new" });
  await vi.waitFor(() => expect(page.card()).toBeDefined());
  const card = b.frame(1, page.card()!);
  await vi.waitFor(() =>
    expect(card.told().note).toMatchObject({
      says: "downloading",
      params: { title: "Another film" },
      ways: [{ is: "change" }, { is: "cancel" }],
    }),
  );
});

it("the word after a press stands in the page that was pressed, though the browser keeps the tab's last page with its own for the way back", async () => {
  const b = await open(added);
  await everywhere(b);
  for (const url of [PAGE, `${PAGE}?next`]) {
    const { page, pill } = await button(b, 1, url);
    pill.ask({ is: "press", said: "new" });
    await vi.waitFor(() => expect(page.card()).toBeDefined());
    const card = b.frame(1, page.card()!);
    await vi.waitFor(() => expect(card.told().note).toBeDefined());
  }
});

it("a download that is done says so on the page it was begun on, with its folder a press away, and on the toolbar's icon where that page is gone", async () => {
  const record = {
    ref: { _tag: "task", id: "t1" },
    revision: "1",
    input: { url: VIDEO },
    state: { _tag: "done" },
    steps: [],
    actions: [{ code: "show_folder" }],
    summary: { title: "A film" },
  };
  /** Presses for it, and lets Arroxy answer only once `meanwhile` happened. */
  const downloaded = async (meanwhile: (page: Button["page"]) => Promise<unknown>) => {
    let goesOn = () => {};
    const over = new Promise<void>((done) => (goesOn = done));
    const b = await open({
      add: async (p) => {
        await over;
        return added["add"]!(p);
      },
      watch: ({ of }) => (JSON.stringify(of).includes("t1") ? [{ _tag: "record", record }] : []),
      get: () => ({ _tag: "task", ...record }),
    });
    await everywhere(b);
    const { page, pill } = await button(b, 1, PAGE);
    pill.ask({ is: "press", said: "new" });
    await vi.waitFor(() => expect(b.calls.some((c) => c.call === "add")).toBe(true));
    await meanwhile(page);
    goesOn();
    return { b, page };
  };
  const { b, page } = await downloaded(async () => {});
  await vi.waitFor(() => expect(page.card()).toBeDefined());
  const card = b.frame(1, page.card()!);
  await vi.waitFor(() => expect(card.told().note?.says).toBe("done"));
  expect(b.badge()).toBe("");
  card.ask({ is: "way", of: card.told().note!.id, way: 0 });
  await vi.waitFor(() =>
    expect(JSON.stringify(b.calls.findLast((c) => c.call === "edit"))).toContain("show_folder"),
  );
  const gone = await downloaded((its) => its.say({ is: "here", doc: "next" }));
  await vi.waitFor(() => expect(gone.b.badge()).toBe("✓"));
});

it("the browser's no to what taking over big files needs is told by the window that asked, or by the next one where the browser closed it", async () => {
  const b = await open();
  const wants = { permissions: ["downloads"] };
  const asks = { is: "asking", settings: { big: { on: true, from: 1, not: [] } }, wants } as const;
  const first = b.popup();
  await vi.waitFor(() => expect(first.told().settings).toBeDefined());
  first.ask(asks);
  first.ask({ is: "denied" });
  await vi.waitFor(() => expect(first.told().denied).toBe("files"));
  first.ask(asks);
  await vi.waitFor(() => expect(first.told().denied).toBeNull());
  first.leave();
  const next = b.popup();
  await vi.waitFor(() => expect(next.told().denied).toBe("files"));
});

it("a sign-in the person lets Arroxy use stays as the button is turned off everywhere, and the permission it hung on goes back with it", async () => {
  const its = { _tag: "signin", ref: { _tag: "signin", site: "kites" }, domains: [SITE] };
  const b = await open({
    get: () => its,
    find: ({ of }) => ({
      records: (of as { _tag: string })._tag === "signin" ? [{ ...its, state: "kept" }] : [],
    }),
  });
  await everywhere(b);
  await b.page(1, PAGE);
  const popup = b.popup();
  await vi.waitFor(() => expect(popup.told().host).toBe(SITE));
  popup.ask({ is: "signIn", site: SITE });
  await vi.waitFor(() => expect(b.memory()).toContain("signIn"));
  const window = b.window();
  await vi.waitFor(() => expect(window.told().signIn?.domains).toEqual([SITE]));
  // What the browser allowed for a site the window asks about no more goes back unused.
  b.permit("cookies");
  window.ask({ is: "signInUse", site: "bays", domains: ["bays.example"], yes: true });
  await vi.waitFor(() => expect(b.permitted()).not.toContain("cookies"));
  // The browser allowed every site before, so it writes down no single one.
  b.permit("cookies");
  window.ask({ is: "signInUse", site: "kites", domains: [SITE], yes: true });
  await vi.waitFor(() => expect(window.told().signIn?.said).toBe("on"));
  const pushed = () =>
    b.calls.flatMap((c) =>
      c.call === "edit" ? [JSON.stringify(c.payload).includes("made-up")] : [],
    );
  popup.ask({ is: "set", settings: { where: "off" } });
  await vi.waitFor(() => expect(b.disk()).toContain('"off"'));
  popup.ask({ is: "signInAgain", site: "kites" });
  await vi.waitFor(() => expect(pushed()).toEqual([true, true]));
  expect(popup.told().signIns).toMatchObject([{ domains: [SITE] }]);
  popup.ask({ is: "signInOff", site: "kites" });
  await vi.waitFor(() => expect(b.permitted()).not.toContain(EVERY));
  await vi.waitFor(() => expect(pushed()).toEqual([true, true, false]));
});

it("Use my sign-in, pressed on the card of a download that waits for one, has Arroxy use it", async () => {
  const record = {
    ref: { _tag: "task", id: "t1" },
    revision: "1",
    input: { url: VIDEO },
    steps: [],
    summary: { title: thing.title },
    state: {
      _tag: "active",
      wait: {
        _tag: "held",
        since: "2027-01-01T00:00:00Z",
        hold: {
          _tag: "hold",
          code: "sign_in",
          movedBy: "person",
          params: { site: "kites", why: "no_sign_in" },
        },
      },
    },
  };
  const its = { _tag: "signin", ref: { _tag: "signin", site: "kites" }, domains: [SITE] };
  const b = await open({
    ...added,
    watch: ({ of }) => (JSON.stringify(of).includes("t1") ? [{ _tag: "record", record }] : []),
    get: ({ ref }) =>
      (ref as { _tag: string })._tag === "task" ? { _tag: "task", ...record } : its,
    find: () => ({ records: [] }),
  });
  await everywhere(b);
  const { page, pill } = await button(b, 1, PAGE);
  pill.ask({ is: "press", said: "new" });
  await vi.waitFor(() => expect(page.card()).toBeDefined());
  const card = b.frame(1, page.card()!);
  await vi.waitFor(() => expect(card.told().note?.ways[0]).toMatchObject({ is: "signIn" }));
  card.ask({ is: "way", of: card.told().note!.id, way: 0 });
  const window = await vi.waitFor(() => b.window());
  await vi.waitFor(() => expect(window.told().signIn?.domains).toEqual([SITE]));
  b.permit("cookies");
  window.ask({ is: "signInUse", site: "kites", domains: [SITE], yes: true });
  await vi.waitFor(() => expect(window.told().signIn).toMatchObject({ said: "on" }));
});

it("the window that asks about the person's account shows the download, its page and whose sign-in it is, and takes an answer for the very sign-in it showed alone", async () => {
  const task = {
    _tag: "task",
    ref: { _tag: "task", id: "t1" },
    revision: "1",
    input: { url: VIDEO },
    summary: { title: thing.title },
    steps: [],
    actions: [{ code: "try_with_account" }, { code: "try_without_account" }],
    state: {
      _tag: "active",
      wait: {
        _tag: "held",
        since: "2027-01-01T00:00:00Z",
        // As the core's `sign_in` hold gives it (contract, codes.ts).
        hold: {
          _tag: "hold",
          code: "sign_in",
          movedBy: "person",
          params: {
            site: "kites",
            why: "ask_first",
            because: "elsewhere",
            source: "explore",
            page: "blog.example",
            account: "a1",
          },
        },
      },
    },
  };
  const b = await open({
    get: ({ ref }) =>
      (ref as { _tag: string })._tag === "task"
        ? task
        : { ref: { _tag: "signin", site: "kites" }, domains: [SITE] },
    find: () => ({ records: [] }),
    watch: ({ of }) =>
      JSON.stringify(of).includes("t1") ? [{ _tag: "record", record: task }] : [],
  });
  await b.page(1, PAGE);
  const popup = b.popup();
  await vi.waitFor(() => expect(popup.told().host).toBeDefined());
  popup.ask({ is: "signIn", site: "kites", task: "t1" });
  await vi.waitFor(() => expect(b.memory()).toContain("signIn"));
  const window = b.window();
  await vi.waitFor(() =>
    expect(window.told().row).toMatchObject({
      title: thing.title,
      site: SITE,
      mark: { signIn: { because: "elsewhere", source: "explore", page: "blog.example" } },
    }),
  );
  await vi.waitFor(() => expect(window.told().signIn?.domains).toEqual([SITE]));
  const shown = { site: "kites", source: "explore", account: "a1" } as const;
  for (const other of [{ site: "bays" }, { source: "file" }, { account: "a2" }] as const) {
    window.ask({ is: "signInMay", ...shown, ...other, may: true });
    await vi.waitFor(() => expect(window.told().note?.params?.["code"]).toBe("stale"));
  }
  window.ask({ is: "signInMay", ...shown, may: true });
  await vi.waitFor(() => expect(window.told().signIn?.said).toBe("with"));
  expect(
    b.calls.flatMap((c) => (c.call === "edit" ? [JSON.stringify(c.payload["batch"])] : [])),
  ).toEqual([
    expect.stringContaining(
      '{"code":"try_with_account","params":{"site":"kites","source":"explore","account":"a1"}',
    ),
  ]);
});

it("a frame in a site's page is told only what it shows, and a press in it counts only where the page's script saw it stand still", async () => {
  let quick = ["builtin.audio"];
  const b = await open({
    ...added,
    get: () => ({ _tag: "device", spec: { quickProfiles: quick } }),
  });
  await everywhere(b);
  const { page, pill, hang } = await button(b, 1, PAGE);
  expect(Object.keys(pill.told()).toSorted()).toEqual([
    "dark",
    "kind",
    "mark",
    "small",
    "thing",
    "token",
  ]);
  const menu = await hang("menu");
  await vi.waitFor(() => expect(menu.told().settings).toEqual({ recent: [] }));
  await vi.waitFor(() => expect(menu.told().quick).toEqual(quick));
  // What the person changes in Arroxy shows as the menu opens again.
  quick = ["builtin.720p", "builtin.audio"];
  await page.say({ is: "away" });
  const again = await hang("menu");
  await vi.waitFor(() => expect(again.told().quick).toEqual(quick));
  b.stands(false);
  pill.ask({ is: "press", said: "new" });
  await vi.waitFor(() => expect(pill.told().again).toBe(1));
  // The menu looks its video up for the sizes; that downloads nothing.
  expect(downloads(b)).toEqual([]);
});

it("a press that wasn't taken is asked for again by the button that takes its place, and by no later one", async () => {
  const b = await open(added);
  await everywhere(b);
  const { page, pill } = await button(b, 1, PAGE);
  const next = async (at: number) => {
    const stand = { is: "stand", at, pointed: true, dark: false, small: false, thing };
    const its = b.frame(1, String((await page.say(stand))["frame"]));
    await vi.waitFor(() => expect(its.told().mark).toBeDefined());
    return its;
  };
  b.stands(false);
  pill.ask({ is: "press", said: "new" });
  await vi.waitFor(() => expect(pill.told().again).toBe(1));
  await page.say({ is: "gone", at: 1 });
  expect((await next(2)).told().again).toBe(1);
  expect((await next(3)).told().again).toBeUndefined();
  expect(downloads(b)).toEqual([]);
});

it("a page of ours in a site's page opens by a key of its own, once, in its own tab and for the page it was made on, and a site's own frame is not heard at all", async () => {
  const b = await open();
  await everywhere(b);
  const [page, other] = [await b.page(1, PAGE), await b.page(2, PAGE)];
  // A document's name is its page's own word, so two may have one.
  await other.say({ is: "here", doc: "doc1" });
  const stand = { is: "stand", at: 1, pointed: false, dark: false, small: false, thing };
  expect(await page.sayFrom(3, stand)).toBeUndefined();
  const key = async () => String((await page.say(stand))["frame"]);
  const first = await key();
  const pill = b.frame(1, first);
  await vi.waitFor(() => expect(pill.told().mark).toBeDefined());
  for (const wrong of [b.frame(1, first), b.frame(2, await key()), b.popupIn(1)]) {
    await vi.waitFor(() => expect(wrong.shut()).toBe(true));
    expect(wrong.told()).toEqual({});
  }
  const late = await key();
  // The tab went on to another page.
  await page.say({ is: "here", doc: "next" });
  const left = b.frame(1, late);
  await vi.waitFor(() => expect(left.shut()).toBe(true));
  expect(left.told()).toEqual({});
});
