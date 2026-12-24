// The Aurora look of old Arroxy, for a person who came over from it before
// this Arroxy had Aurora.  The import carries the look since, so this is for
// answers older than that: once, at the first start that knows Aurora, the
// core reads which look they had and gives it back, or offers it where old
// Arroxy's folder no longer says.  Someone who left their settings behind, or
// has picked a look here since, keeps what they have.
//
// What was decided stands on Host's upgrade record (`OldLook`), so it is
// decided once, whatever they pick after.

import { Effect, Schema } from "effect";
import type { Settings } from "./settings.ts";
import { now } from "./time.ts";

/**
 * How it was decided: theirs `kept`, Aurora `given` or, with the old look
 * unknown, `offered`, each told by a notice until it is answered; `told`
 * after.
 */
export const OldLook = Schema.Literals(["kept", "given", "offered", "told"]);
export type OldLook = typeof OldLook.Type;

/** The style old Arroxy kept; `unknown` where its folder is gone or can't be read. */
export type OldStyle = "aurora" | "minimal" | "unknown";
/**
 * The style in old Arroxy's own settings, `common`.  Aurora was what it
 * shipped with, and before 0.6 the only one, so only Minimal, which is
 * Arroxy's own theme here, is ever said.
 */
export const styleOf = (common: { readonly [key: string]: unknown }) =>
  common["uiStyle"] === "minimal" ? "minimal" : "aurora";

/** Aurora as a device's patch, and the way back to Arroxy's own theme. */
export const wearAurora = { lightTheme: "aurora", darkTheme: "aurora" } as const;
export const wearOwn = { lightTheme: null, darkTheme: null } as const;

export interface OldLookPart {
  /** The style in old Arroxy's folder `place`, which is only read. */
  readonly style: (place: string) => Effect.Effect<OldStyle>;
  /** This computer's own device, and the look it wears. */
  readonly device: Effect.Effect<{ readonly id: string; readonly wears: Worn }>;
  /** Gives that device Aurora in light and dark; runs in Host's transaction. */
  readonly wear: Effect.Effect<void, unknown>;
}

/** The preferences that make a device's look: one picked is a look of the person's own, which Aurora would undo. */
export const lookKeys: ReadonlyArray<string> = ["lightTheme", "darkTheme", "accent", "glass"];
/** Aurora in light and dark, another look somebody `picked`, or Arroxy's own. */
export type Worn = "aurora" | "picked" | "own";
export const wornBy = (spec: { readonly [key: string]: unknown }): Worn =>
  spec["lightTheme"] === "aurora" && spec["darkTheme"] === "aurora"
    ? "aurora"
    : lookKeys.some((k) => (spec[k] ?? null) !== null)
      ? "picked"
      : "own";
/** Whether the person is told of `look` while their device `wears` this: once they pick another, neither the news nor its button is right. */
export const tells = (look: OldLook | undefined, wears: Worn): look is "given" | "offered" =>
  (look === "given" && wears === "aurora") || (look === "offered" && wears === "own");

/** The part on the core's Settings. */
export const oldLook = (
  settings: Pick<Settings, "thisDevice" | "deviceRecord" | "write">,
  style: OldLookPart["style"],
): OldLookPart => ({
  style,
  device: Effect.gen(function* () {
    const id = yield* settings.thisDevice;
    const spec = (yield* settings.deviceRecord(id, id))?.spec ?? {};
    return { id, wears: wornBy(spec) };
  }).pipe(Effect.orDie),
  wear: Effect.gen(function* () {
    const id = yield* settings.thisDevice;
    yield* settings.write([{ ref: { _tag: "device", id }, patch: wearAurora }], {
      dryRun: false,
      who: { device: id, client: "core" },
      at: yield* now,
    });
  }),
});

/** What is decided for an answered import, `leftOut` where it left the settings behind. */
export const lookFor = (
  part: OldLookPart,
  place: string | undefined,
  leftOut: boolean,
): Effect.Effect<Exclude<OldLook, "told">> =>
  Effect.gen(function* () {
    if (leftOut || (yield* part.device).wears !== "own") return "kept";
    const style = place === undefined ? "unknown" : yield* part.style(place);
    return style === "aurora" ? "given" : style === "minimal" ? "kept" : "offered";
  });
