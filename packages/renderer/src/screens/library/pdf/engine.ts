// A PDF drawn by pdf.js into the window: everything of pdf.js this window uses is
// behind `openPdf`, loaded only once a document is opened (PdfPane.tsx).
//
// What callers rely on:
// - It asks for the parts of the file it draws, a few at a time, and never for the
//   whole of it, so a scan of hundreds of megabytes opens at once.
// - A file is someone else's: no script in it runs, none of its forms can be filled in
//   or sent, and of its links only those to a web page open, as any link of the window.
// - Its worker, character maps, fonts and decoders are files of this build.
import * as pdfjs from "pdfjs-dist";
// Reads what `pdfjs-dist` leaves on the window, so it comes after it.
import {
  EventBus,
  LinkTarget,
  PDFFindController,
  PDFLinkService,
  PDFViewer,
} from "pdfjs-dist/web/pdf_viewer.mjs";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import "./pdf.css";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

// Each under its own name in pdf.js, which the build's has more in than.
const data = new Map(
  Object.entries(
    import.meta.glob<string>(
      [
        "../../../../node_modules/pdfjs-dist/cmaps/*.bcmap",
        "../../../../node_modules/pdfjs-dist/standard_fonts/*.{pfb,ttf}",
        "../../../../node_modules/pdfjs-dist/wasm/{jbig2,openjpeg}.wasm",
      ],
      { query: "?url&no-inline", import: "default", eager: true },
    ),
  ).map(([path, url]) => [path.split("/").at(-1)!, url]),
);
class OwnData {
  async fetch({ filename }: { filename: string }) {
    const url = data.get(filename);
    const r = url === undefined ? undefined : await fetch(url);
    if (!r?.ok) throw new Error(`The build has no ${filename}`);
    return new Uint8Array(await r.arrayBuffer());
  }
}

/** How many parts of the file are read at once: under what the core answers at once (playback.ts, `MAX_INFLIGHT`) and the browser asks one server for, with room for a video that plays meanwhile. */
const AT_ONCE = 4;

/** The bytes of a file from `from` up to `to`. */
export type ReadPart = (from: number, to: number) => Promise<Uint8Array<ArrayBuffer>>;

class Parts extends pdfjs.PDFDataRangeTransport {
  readonly #read: ReadPart;
  readonly #lost: () => void;
  #waiting: Array<readonly [from: number, to: number]> = [];
  #going = 0;
  constructor(size: number, read: ReadPart, lost: () => void) {
    super(size, null);
    this.#read = read;
    this.#lost = lost;
  }
  override requestDataRange(from: number, to: number) {
    this.#waiting.push([from, to]);
    this.#next();
  }
  override abort() {
    this.#waiting = [];
  }
  #next() {
    while (this.#going < AT_ONCE) {
      // The last asked for is of the page in view, after those scrolled past.
      const part = this.#waiting.pop();
      if (part === undefined) return;
      this.#going++;
      this.#read(...part)
        .then((bytes) => this.onDataRange(part[0], bytes), this.#lost)
        .finally(() => {
          this.#going--;
          this.#next();
        });
    }
  }
}

class Links extends PDFLinkService {
  override addLinkAttributes(link: HTMLAnchorElement, url: string) {
    if (/^https?:$/.test(URL.parse(url)?.protocol ?? "")) super.addLinkAttributes(link, url, true);
  }
}

/** What was looked for: which of them shows, and how many there are so far. */
export interface Found {
  readonly at: number;
  readonly count: number;
  /** Not every page was looked through yet. */
  readonly looking: boolean;
}

export interface Asked {
  /** What scrolls, positioned absolutely, and the one element in it, which takes the pages. */
  readonly container: HTMLDivElement;
  readonly size: number;
  readonly read: ReadPart;
  /** The page it opens at, or the last where it has fewer. */
  readonly page: number;
  /** A page's name for a screen reader. */
  readonly pageName: (page: number) => string;
  readonly on: {
    readonly opened: (pages: number) => void;
    readonly page: (page: number) => void;
    /** Whether the pages are as wide as their place, and follow it. */
    readonly fits: (fits: boolean) => void;
    readonly found: (found: Found) => void;
    /** It has a password: `give` tries one; `wrong`, the last wasn't it. */
    readonly locked: (give: (password: string) => void, wrong: boolean) => void;
    /** It is no PDF, or too damaged to open. */
    readonly broken: () => void;
    /** A part of it couldn't be read. */
    readonly lost: () => void;
  };
}
export interface OpenPdf {
  readonly goTo: (page: number) => void;
  readonly larger: () => void;
  readonly smaller: () => void;
  readonly fit: () => void;
  /** Finds `words` in the whole document and shows the first from the page in view; the same again, the next one, or the one before. None: finds no more. */
  readonly find: (words: string, before?: boolean) => void;
  readonly close: () => void;
}

const FITS = "page-width";
/** In less room, in px, pages take all of it, as on a phone. */
const NARROW = 480;

export const openPdf = ({ container, size, read, page, pageName, on }: Asked): OpenPdf => {
  const off = new AbortController();
  const live =
    <A extends ReadonlyArray<unknown>>(f: (...a: A) => void) =>
    (...a: A) => {
      if (!off.signal.aborted) f(...a);
    };
  const eventBus = new EventBus();
  const linkService = new Links({ eventBus, externalLinkTarget: LinkTarget.BLANK });
  const findController = new PDFFindController({ eventBus, linkService });
  const viewer = new PDFViewer({
    container,
    eventBus,
    linkService,
    findController,
    // Its links and what is drawn of the rest; nothing to fill in.
    annotationMode: pdfjs.AnnotationMode.ENABLE,
    removePageBorders: container.clientWidth < NARROW,
    enableSelectionRendering: false,
    // Its types leave this option out.
    ...({ abortSignal: off.signal } as object),
    // None of its own words: the window gives each page its name, once they are there.
    l10n: {
      getLanguage: () => document.documentElement.lang,
      getDirection: () => document.documentElement.dir,
      get: async () => "",
      translate: async () => {},
      translateOnce: async () => {},
      destroy: async () => {},
      pause: () => {},
      resume: () => {},
    } as never,
  });
  linkService.setViewer(viewer);

  const listen = (event: string, f: (e: never) => void) =>
    eventBus.on(event, live(f as (e: unknown) => void), { signal: off.signal });
  const fits = () => viewer.currentScaleValue === FITS;
  listen("pagesinit", () => {
    for (const el of container.querySelectorAll<HTMLElement>(".page"))
      el.setAttribute("aria-label", pageName(Number(el.dataset["pageNumber"])));
    viewer.currentScaleValue = FITS;
    if (page > 1) viewer.currentPageNumber = Math.min(page, viewer.pagesCount);
    on.opened(viewer.pagesCount);
  });
  listen("pagechanging", ({ pageNumber }: { pageNumber: number }) => on.page(pageNumber));
  listen("scalechanging", () => on.fits(fits()));

  let asked = "";
  let looking = false;
  const found = ({ matchesCount: m }: { matchesCount: { current: number; total: number } }) =>
    on.found({ at: m.current, count: m.total, looking });
  listen("updatefindmatchescount", found);
  listen("updatefindcontrolstate", (e: { state: number } & Parameters<typeof found>[0]) => {
    looking = e.state === PENDING;
    found(e);
  });

  let wide = container.clientWidth;
  const resized = new ResizeObserver(() => {
    if (container.clientWidth === wide) return;
    wide = container.clientWidth;
    if (wide > 0 && fits()) viewer.currentScaleValue = FITS;
  });
  resized.observe(container);
  // A pinch on a trackpad comes as the wheel with Ctrl, which would zoom the whole window.
  container.addEventListener(
    "wheel",
    (e) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      viewer.updateScale({
        drawingDelay: 400,
        scaleFactor: Math.exp(-e.deltaY / 100),
        origin: [e.clientX, e.clientY],
      });
    },
    { passive: false, signal: off.signal },
  );

  const loading = pdfjs.getDocument({
    range: new Parts(size, read, live(on.lost)),
    disableAutoFetch: true,
    disableStream: true,
    enableXfa: false,
    useWorkerFetch: false,
    BinaryDataFactory: OwnData,
    verbosity: pdfjs.VerbosityLevel.ERRORS,
  });
  loading.onPassword = live((give: (password: string) => void, why: number) =>
    on.locked(give, why === pdfjs.PasswordResponses.INCORRECT_PASSWORD),
  );
  loading.promise.then(
    live((pdf: pdfjs.PDFDocumentProxy) => {
      linkService.setDocument(pdf);
      viewer.setDocument(pdf);
    }),
    live(on.broken),
  );

  return {
    goTo: (n) => {
      viewer.currentPageNumber = n;
    },
    larger: () => viewer.increaseScale(),
    smaller: () => viewer.decreaseScale(),
    fit: () => {
      viewer.currentScaleValue = FITS;
    },
    find: (words, before = false) => {
      if (words === "") return void eventBus.dispatch("findbarclose", { source: null });
      const type = words === asked ? "again" : "";
      asked = words;
      eventBus.dispatch("find", {
        source: null,
        type,
        query: words,
        caseSensitive: false,
        entireWord: false,
        matchDiacritics: false,
        highlightAll: true,
        findPrevious: before,
      });
    },
    close: () => {
      if (off.signal.aborted) return;
      off.abort();
      resized.disconnect();
      viewer.setDocument(null as never);
      linkService.setDocument(null);
      void loading.destroy();
    },
  };
};
/** pdf.js's word for a search still on its way (`FindState`). */
const PENDING = 3;
