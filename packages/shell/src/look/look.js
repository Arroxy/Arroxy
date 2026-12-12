// What a page reads of the browser, as the stock Chromium of this Electron
// shows it, in every frame of Explore's pages, before any page script runs:
// a content script in the page's own world, which Chromium also runs in a
// frame a script makes with no address, where Electron runs no preload.
// - window.chrome: Electron's is an empty object; Chromium's has loadTimes,
//   csi and app (chrome/renderer/loadtimes_bindings.cc and the app
//   bindings), and Google's sign-in refuses a browser without them.
// - navigator.languages: the app's language alone, which is the first of
//   the list Electron builds from it and the system's languages.
// - Permission answers: `prompt`, as Chromium answers before anyone decided,
//   though the session refuses every request; and Notification.permission.
// - navigator.share and canShare, where Chromium has them (macOS and
//   Windows); share() answers as a dismissed share sheet.
// Workers have no such code: a dedicated worker's language is set through the
// debugger (workerLanguage.ts); shared and service workers read what Electron
// gives them.
//
// Each function reads as native: a Proxy prints `function () { [native
// code] }`, and Function.prototype.toString is a Proxy that names the app
// methods, as Chromium's bindings are named. Every Proxy refuses a
// prototype chain through itself as a native function does. A page can
// still tell this from Chromium by deliberate lie-detection. Each Electron
// update, compare what a page reads here with Chrome for Testing of the
// same version (chromiumLook.ts).
(() => {
  "use strict";
  const chrome = window.chrome;
  // Chromium's own window.chrome has the app object; a frame that has it
  // was set up already.
  if (chrome && "app" in chrome) return;

  // Built-ins taken now, so a page that patches them later sees no calls.
  const { apply, getPrototypeOf, setPrototypeOf, getOwnPropertyDescriptor, defineProperty } =
    Reflect;
  const mapGet = WeakMap.prototype.get;
  const mapSet = WeakMap.prototype.set;
  const indexOf = String.prototype.indexOf;
  const slice = String.prototype.slice;
  const captureStack = Error.captureStackTrace;
  const later = setTimeout;
  const ProxyOf = Proxy;

  // ---- loadTimes() and csi(): their values by Chromium's rules, from the
  // navigation's timing.
  const navigation = () => performance.getEntriesByType("navigation")[0];
  const navigationType = (nav) =>
    nav?.type === "reload" ? "Reload" : nav?.type === "back_forward" ? "BackForward" : "Other";
  const transition = { Reload: 16, BackForward: 6, Other: 15 };
  let lastPageT = 0;
  // `(0, function …)`: a function expression assigned through a comma gets
  // no name, as Chromium's loadTimes and csi have none.
  const loadTimesValue =
    (0,
    function () {
      const nav = navigation();
      const origin = performance.timeOrigin;
      const seconds = (t) => (t > 0 ? (origin + t) / 1000 : 0);
      const paint = performance.getEntriesByName("first-paint")[0];
      const protocol = nav?.nextHopProtocol ?? "";
      const alpn = location.protocol === "https:" && protocol !== "";
      return {
        requestTime: origin / 1000,
        startLoadTime: origin / 1000,
        commitLoadTime: seconds(nav?.responseStart ?? 0),
        finishDocumentLoadTime: seconds(nav?.domContentLoadedEventEnd ?? 0),
        finishLoadTime: seconds(nav?.loadEventEnd ?? 0),
        firstPaintTime: paint ? seconds(paint.startTime) : 0,
        firstPaintAfterLoadTime: 0,
        navigationType: navigationType(nav),
        wasFetchedViaSpdy: protocol === "h2" || protocol.startsWith("h3"),
        wasNpnNegotiated: alpn,
        npnNegotiatedProtocol: alpn ? protocol : protocol === "" ? "" : "unknown",
        wasAlternateProtocolAvailable: false,
        connectionInfo: protocol || "unknown",
      };
    });
  const csiValue =
    (0,
    function () {
      const nav = navigation();
      const origin = performance.timeOrigin;
      // Chromium's pageT has microseconds and never goes back.
      lastPageT = Math.max(
        lastPageT,
        Math.round((performance.now() + Math.random() * 0.1) * 1000) / 1000,
      );
      return {
        startE: Math.trunc(origin),
        onloadT:
          nav && nav.domContentLoadedEventEnd > 0
            ? Math.trunc(origin + nav.domContentLoadedEventEnd)
            : 0,
        pageT: lastPageT,
        tran: transition[navigationType(nav)],
      };
    });

  // ---- Proxies that read as native.
  // What Function.prototype.toString prints for each named fake.
  const sources = new WeakMap();
  // A Proxy that refuses a prototype chain through itself, as a native
  // function does, where a plain Proxy would accept it and then loop.
  const guarded = (target, handler) => {
    let proxy;
    const refuseCycle = (t, proto) => {
      for (let p = proto; p !== null; p = getPrototypeOf(p)) {
        if (p !== proxy && p !== t) continue;
        // Chromium: Reflect.setPrototypeOf answers false; Object.setPrototypeOf
        // and __proto__ throw this TypeError, its stack starting at the
        // native caller. V8 names Reflect's frame first when it called the trap.
        const error = new TypeError("Cyclic __proto__ value");
        captureStack(error, refuseCycle);
        const stack = error.stack;
        if (
          typeof stack === "string" &&
          apply(indexOf, stack, ["\n    at Reflect.setPrototypeOf ("]) ===
            apply(indexOf, stack, ["\n"])
        )
          return false;
        throw error;
      }
      return setPrototypeOf(t, proto);
    };
    handler.setPrototypeOf = refuseCycle;
    proxy = new ProxyOf(target, handler);
    return proxy;
  };
  // loadTimes and csi: called or constructed, with no arguments whatever
  // the page passes, as Chromium's ignore them.
  const plain = (value) => {
    const proxy = guarded(value, {
      apply: () => apply(value, undefined, []),
      construct: () => apply(value, undefined, []),
    });
    const prototype = getOwnPropertyDescriptor(value, "prototype")?.value;
    if (prototype)
      defineProperty(prototype, "constructor", {
        value: proxy,
        writable: true,
        enumerable: false,
        configurable: true,
      });
    return proxy;
  };
  // An app method: a method's target gives it Chromium's name, length, no
  // prototype and no constructor. `run` answers its arguments, or `refuse`.
  const refuse = {};
  const method = (name, signature, run) => {
    const handler = {
      apply(_target, _self, args) {
        const answer = run(args);
        if (answer !== refuse) return answer;
        const error = new TypeError(`Error in invocation of app.${name}(${signature}): `);
        captureStack(error, handler.apply);
        throw error;
      },
    };
    const proxy = guarded({ [name]() {} }[name], handler);
    apply(mapSet, sources, [proxy, `function ${name}() { [native code] }`]);
    return proxy;
  };
  const noArguments = (value) => (args) => (args.length === 0 ? value : refuse);

  // ---- Function.prototype.toString, naming the fakes.
  const ownFunctionPrototype = Function.prototype;
  const original = ownFunctionPrototype.toString;
  // The frame V8 adds for the trap below, named after its key `apply` in an
  // object literal; renaming the key changes this text.
  const trapFrame = "\n    at Object.apply (";
  let toString;
  toString = guarded(original, {
    apply(target, self, args) {
      if (self === toString) return "function toString() { [native code] }";
      const named = apply(mapGet, sources, [self]);
      if (named !== undefined) return named;
      let out;
      try {
        out = apply(target, self, args);
      } catch (error) {
        // A native toString's error has no frame of its own: drop the trap's.
        const stack = error && error.stack;
        if (typeof stack === "string") {
          const from = apply(indexOf, stack, [trapFrame]);
          const to = from < 0 ? -1 : apply(indexOf, stack, [")", from]);
          if (to >= 0) error.stack = apply(slice, stack, [0, from]) + apply(slice, stack, [to + 1]);
        }
        throw error;
      }
      // A function from another frame: that frame's toString knows its
      // fakes. Only a Proxy could see this prototype read, and every Proxy
      // prints alike.
      const prototype = getPrototypeOf(self);
      if (prototype === ownFunctionPrototype || prototype === null) return out;
      const theirs = getOwnPropertyDescriptor(prototype, "toString")?.value;
      if (typeof theirs !== "function" || theirs === toString) return out;
      try {
        return apply(theirs, self, args);
      } catch {
        return out;
      }
    },
  });
  ownFunctionPrototype.toString = toString;

  if (chrome) fillChrome();

  // ---- navigator.languages, permissions and sharing.
  // The accessor `key` of `proto`, with `change` answering for the real
  // one's answer (which still checks its receiver, as native code does).
  const getter = (proto, key, change) => {
    const original = getOwnPropertyDescriptor(proto, key);
    if (!original || !original.get) return;
    const proxy = guarded(original.get, {
      apply: (target, self, args) => change(apply(target, self, args), self),
    });
    apply(mapSet, sources, [proxy, `function get ${key}() { [native code] }`]);
    defineProperty(proto, key, { ...original, get: proxy });
  };
  const frozen = Object.freeze;

  if (typeof Navigator === "function") {
    // One frozen list, the same each time, as Chromium's.
    let languages;
    getter(Navigator.prototype, "languages", (list) => (languages ??= frozen([list[0]])));
  }

  // What Chromium answers a permission query before anyone decided, for a
  // fresh profile on a secure origin (Chrome for Testing 156, each by the name
  // the status itself reports); a name not here keeps the session's own answer.
  if (typeof PermissionStatus === "function") {
    const answers = {
      __proto__: null,
      geolocation: "prompt",
      notifications: "prompt",
      midi: "prompt",
      video_capture: "prompt",
      audio_capture: "prompt",
      background_fetch: "granted",
      background_sync: "granted",
      durable_storage: "prompt",
      sensors: "granted",
      clipboard_read: "prompt",
      clipboard_write: "granted",
      screen_wake_lock: "granted",
      display_capture: "prompt",
      payment_handler: "granted",
      idle_detection: "prompt",
      periodic_background_sync: "denied",
      "storage-access": "granted",
      "window-management": "prompt",
      local_fonts: "prompt",
      "captured-surface-control": "prompt",
      "keyboard-lock": "granted",
      "pointer-lock": "granted",
    };
    const name = getOwnPropertyDescriptor(PermissionStatus.prototype, "name")?.get;
    if (name)
      getter(PermissionStatus.prototype, "state", (state, self) => {
        const asked = apply(name, self, []);
        return asked in answers ? answers[asked] : state;
      });
  }
  if (typeof Notification === "function") getter(Notification, "permission", () => "default");

  // navigator.share and canShare, in Chromium's place among Navigator's
  // members, where Chromium has them: secure pages on macOS and Windows.
  // canShare answers by Chromium's rules (a page's `ShareData` read as the
  // browser reads it); share() is the sheet's dismissal, since Explore has no
  // sheet.
  const platform = navigator.userAgentData?.platform;
  if (
    typeof Navigator === "function" &&
    window.isSecureContext &&
    (platform === "macOS" || platform === "Windows") &&
    !("share" in navigator)
  ) {
    const TypeErr = TypeError;
    const Exception = DOMException;
    const Url = URL;
    const FileOf = File;
    const isFile = (v) => apply(Object.prototype.isPrototypeOf, FileOf.prototype, [v]);
    const iterator = Symbol.iterator;
    const reject = (error) => apply(Promise.reject, Promise, [error]);
    // A foreign receiver is refused by the real getter of a Navigator member.
    const receiverCheck = getOwnPropertyDescriptor(Navigator.prototype, "userAgent").get;
    const activation = getOwnPropertyDescriptor(Navigator.prototype, "userActivation")?.get;
    const active = getOwnPropertyDescriptor(
      globalThis.UserActivation?.prototype ?? {},
      "isActive",
    )?.get;
    const prefix = (who) => `Failed to execute '${who}' on 'Navigator': `;

    // `ShareData` from what the page passed, or the TypeError Chromium throws.
    const shareData = (data, who) => {
      if (
        data !== undefined &&
        data !== null &&
        typeof data !== "object" &&
        typeof data !== "function"
      )
        throw new TypeErr(`${prefix(who)}The provided value is not of type 'ShareData'.`);
      const read = (member) => (data == null ? undefined : data[member]);
      const out = { files: [], title: undefined, text: undefined, url: undefined };
      const files = read("files");
      if (files !== undefined) {
        const inFiles = `${prefix(who)}Failed to read the 'files' property from 'ShareData': `;
        if (files === null || (typeof files !== "object" && typeof files !== "function"))
          throw new TypeErr(`${inFiles}The provided value cannot be converted to a sequence.`);
        const iterate = files[iterator];
        if (typeof iterate !== "function")
          throw new TypeErr(`${inFiles}The object must have a callable @@iterator property.`);
        for (const file of { [iterator]: () => apply(iterate, files, []) }) {
          if (!isFile(file)) throw new TypeErr(`${inFiles}Failed to convert value to 'File'.`);
          out.files.push(file);
        }
      }
      for (const member of ["text", "title", "url"]) {
        const value = read(member);
        if (value !== undefined) out[member] = `${value}`;
      }
      return out;
    };
    // An address Chromium shares: http or https, read against the page's.
    const shareable = (url) => {
      try {
        const { protocol } = new Url(url, document.baseURI);
        return protocol === "http:" || protocol === "https:";
      } catch {
        return false;
      }
    };
    // The files Chromium shares: by extension and by type, both from its lists.
    const extensions = new Set(
      "avif bmp css csv ehtml flac gif htm html ico jfif jpeg jpg m4a m4v mp3 mp4 mpeg mpg oga ogg ogm ogv opus pdf pjp pjpeg png shtm shtml svg svgz text tif tiff txt wav weba webm webp xbm".split(
        " ",
      ),
    );
    const types = new Set(
      "audio/flac audio/mp3 audio/mpeg audio/ogg audio/wav audio/webm audio/x-m4a video/mp4 video/mpeg video/ogg video/webm image/avif image/bmp image/gif image/jpeg image/png image/svg+xml image/tiff image/webp image/x-icon image/x-xbitmap text/css text/csv text/html text/plain application/pdf".split(
        " ",
      ),
    );
    const setHas = Set.prototype.has;
    const lower = String.prototype.toLowerCase;
    const lastIndexOf = String.prototype.lastIndexOf;
    const permitted = (file) => {
      const dot = apply(lastIndexOf, file.name, ["."]);
      const extension = dot < 0 ? "" : apply(lower, apply(slice, file.name, [dot + 1]), []);
      return (
        apply(setHas, extensions, [extension]) &&
        apply(setHas, types, [apply(lower, file.type, [])])
      );
    };
    const hasFields = (d) =>
      d.title !== undefined || d.text !== undefined || d.url !== undefined || d.files.length > 0;

    const fail = (error, from) => {
      captureStack(error, from);
      return error;
    };
    const canShare = guarded({ canShare() {} }.canShare, {
      apply: (_target, self, args) => {
        try {
          apply(receiverCheck, self, []);
        } catch {
          throw fail(new TypeErr("Illegal invocation"), canShare);
        }
        let data;
        try {
          data = shareData(args[0], "canShare");
        } catch (error) {
          throw fail(error, canShare);
        }
        return hasFields(data) && (data.url === undefined || shareable(data.url));
      },
    });
    const share = guarded({ share() {} }.share, {
      apply: (_target, self, args) => {
        const who = prefix("share");
        try {
          apply(receiverCheck, self, []);
        } catch {
          return reject(new TypeErr(`${who}Illegal invocation`));
        }
        if (!(activation && active && apply(active, apply(activation, self, []), [])))
          return reject(
            new Exception(
              `${who}Must be handling a user gesture to perform a share request.`,
              "NotAllowedError",
            ),
          );
        let data;
        try {
          data = shareData(args[0], "share");
        } catch (error) {
          return reject(error);
        }
        if (!hasFields(data))
          return reject(
            new TypeErr(
              `${who}No known share data fields supplied. If using only new fields (other than title, text and url), you must feature-detect them first.`,
            ),
          );
        if (data.url !== undefined && !shareable(data.url))
          return reject(new TypeErr(`${who}Invalid URL`));
        let bytes = 0;
        for (const file of data.files) bytes += file.size;
        if (data.files.length > 10 || bytes > 50 * 1024 * 1024)
          return reject(new Exception(`${who}Permission denied`, "NotAllowedError"));
        if (!data.files.every(permitted))
          return reject(new Exception("Permission denied", "NotAllowedError"));
        return reject(new Exception("Share canceled", "AbortError"));
      },
    });
    apply(mapSet, sources, [canShare, "function canShare() { [native code] }"]);
    apply(mapSet, sources, [share, "function share() { [native code] }"]);

    // Chromium lists them between storageBuckets and clearAppBadge.
    const members = Reflect.ownKeys(Navigator.prototype);
    const at = members.findIndex((k) => k === "clearAppBadge" || k === "getBattery");
    const later = (at < 0 ? [] : members.slice(at)).map((k) => [
      k,
      getOwnPropertyDescriptor(Navigator.prototype, k),
    ]);
    for (const [k] of later) Reflect.deleteProperty(Navigator.prototype, k);
    for (const [k, value] of [
      ["canShare", canShare],
      ["share", share],
    ])
      defineProperty(Navigator.prototype, k, {
        value,
        writable: true,
        enumerable: true,
        configurable: true,
      });
    for (const [k, d] of later) defineProperty(Navigator.prototype, k, d);
  }
  // The chrome object itself, once the helpers above exist.
  function fillChrome() {
    chrome.loadTimes = plain(loadTimesValue);
    chrome.csi = plain(csiValue);
    chrome.app = {
      isInstalled: false,
      getDetails: method("getDetails", "", noArguments(null)),
      getIsInstalled: method("getIsInstalled", "", noArguments(false)),
      installState: method("installState", "optional function callback", (args) => {
        const callback = args[0];
        if (args.length > 1 || (callback != null && typeof callback !== "function")) return refuse;
        if (typeof callback === "function") later(callback, 0, "not_installed");
        return undefined;
      }),
      runningState: method("runningState", "", noArguments("cannot_run")),
      InstallState: {
        DISABLED: "disabled",
        INSTALLED: "installed",
        NOT_INSTALLED: "not_installed",
      },
      RunningState: { CANNOT_RUN: "cannot_run", READY_TO_RUN: "ready_to_run", RUNNING: "running" },
    };
  }
})();
