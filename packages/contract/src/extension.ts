// What a browser extension sends where it may not send what every other client
// does.  Everything else it sends and reads is the contract's own calls, cut to
// what the core allows it (core, extensionMay.ts), which refuses the rest as
// `not_for_extensions`.

import { Schema } from "effect";
import { Count, ProfileKey, Revision, SiteKey } from "./base.ts";
import {
  arr,
  type In,
  OwnJsonObject,
  OwnText,
  opt,
  reqDescribed,
  SiteText,
  struct,
  Yes,
} from "./codec.ts";
import { BrowserGoesOn } from "./codes.ts";
import { SignInOne, TaskOne } from "./refs.ts";

import { Cookie, Keep, SizeOk } from "./writes.ts";

/**
 * What each call of an extension's that names a place says of the browser it is
 * from: a push, a press, an add, beside its `place` in `facts`, and the `where` of
 * sign-ins.
 *
 * `life`: a random name for this life of the browser's memory, never written to
 * its disk, so that a copy of its profile has another; absent where the browser
 * can't keep one.  `order`: when the call was sent, in milliseconds since the Unix
 * epoch, later than every one before it.  One life that speaks before and after
 * another is another browser by the same name: the core forgets all that name
 * gave, and tells each (`twin`), as it does of a browser that says no `life`,
 * which can't know whether it is one of two.
 */
const speaks = { life: opt(OwnText), order: Count };
export const ExtensionSpeaks = struct(speaks);
export type ExtensionSpeaks = In<typeof ExtensionSpeaks>;

/**
 * A press: an action the record offered, by its code and params, its slots
 * filled by what each needs.  The core finds that action on the record as it
 * stands and sends the call it composed, so an extension built for an older
 * core presses a button whose call a newer one writes another way.
 */
export const Press = struct({
  code: OwnText,
  params: opt(OwnJsonObject),
  // With `pause` alone, on a download it took over from the browser: the
  // browser goes on with its own, and why, which the download then says.
  browserGoesOn: opt(BrowserGoesOn),
  slots: opt(
    struct({
      link: opt(SiteText),
      sizeOk: opt(SizeOk),
      // A list's question's answer: which entries it keeps, and the one
      // profile they all read; absent, as the question preselects.
      keep: opt(Keep),
      profile: opt(ProfileKey),
    }),
  ),
  // The browser it was pressed in, by any place there: what it starts may go out
  // with that browser's sign-in, which the core then asks for.  It names no
  // container, and says of a private window's download only that the browser is there.
  place: opt(OwnText),
  life: speaks.life,
  order: opt(speaks.order),
});

/**
 * The one `edit` an extension sends: a single press on a download it added,
 * or on that download's question (`answer`, its `accept` and List more).
 */
export const PressEdit = struct({
  batch: arr(
    struct({
      ref: TaskOne,
      revision: reqDescribed(Revision, "The revision the record was read at"),
      patch: struct({ press: Press }),
    }),
  ),
});
export type PressEdit = In<typeof PressEdit>;

/**
 * The other `edit` an extension sends: one site's cookies from one `place`, the
 * container or profile the person turned the site on in.
 *
 * `place` is the browser's name, a dot and the container's, both random or the
 * browser's own word, which the extension keeps; an add says the same one
 * (`AddFacts`), so the core can tell a press there from a press anywhere else.
 * `pressed`: the person just asked for it, which gives the site to this place, in
 * place of any that held it, but where the cookies sign no one in (`not_signed_in`)
 * or sign-ins are off there (`sign_in_unread`).  Without that, only an answer to `wanted` is taken,
 * with no cookies where the browser is signed out of the site, or a `stop`, which
 * takes the sign-in back; from a place that holds the site no more it is skipped
 * `not_held`, and so is one that arrives after a later one (`order`), as on a
 * line that broke, so the last press wins.
 *
 * While a place holds a site, the site uses that place's sign-in alone, and its
 * record's mode reads `extension`; its own mode holds again after a `stop`, a
 * removal in Arroxy or another pick there.
 */
export const CookiePush = struct({
  batch: arr(
    struct({
      ref: SignInOne,
      patch: struct({
        push: struct({
          source: Schema.Literal("extension"),
          cookies: arr(Cookie),
          userAgent: opt(OwnText),
          place: OwnText,
          ...speaks,
          pressed: opt(Yes),
          stop: opt(Yes),
        }),
      }),
    }),
  ),
});
export type CookiePush = In<typeof CookiePush>;

/**
 * The `where` of the sign-ins an extension finds or watches: the sites, and the
 * places it holds them in, without which it is told of no `state` and says
 * nothing of itself (`ExtensionSpeaks`).
 */
export const ExtensionSignInWhere = struct({
  ids: arr(SiteKey),
  places: opt(arr(OwnText)),
  life: speaks.life,
  order: opt(speaks.order),
});

/**
 * What an extension is sent of a sign-in's record, in place of all the record
 * holds: never whether another source signs the site in.
 */
export interface ExtensionSignIn {
  readonly _tag: "signin";
  readonly ref: { readonly _tag: "signin"; readonly site: string };
  /** The domains whose cookies Arroxy takes for the site, which keeps those of its hosts; none where it takes the extension's for no such site. */
  readonly domains?: ReadonlyArray<string>;
  /** Arroxy can't tell a sign-in at the site from a visit: any cookies of it count as `kept`. */
  readonly unsure?: true;
  /**
   * What became of the cookies it pushed: `kept`, and downloads use them;
   * `signed_out`: they sign no one in, or no longer, and downloads wait for ones
   * that do; `unread`: sign-ins are off there.  Absent: Arroxy has none from its
   * places, as after the person removed the sign-in there or turned the site on
   * in another browser.
   */
  readonly state?: "kept" | "signed_out" | "unread";
  /** The name it asked by, where Arroxy has another for the site by now. */
  readonly was?: string;
  /**
   * Another browser by the same name: `maybe`, where another life spoke after this
   * one last did, which any call from here settles; `met`: both lost what they gave,
   * and each is to take a new name.
   */
  readonly twin?: "maybe" | "met";
  /** A download of its own is about to go out with them and waits some seconds for a fresh push. */
  readonly wanted?: true;
}
