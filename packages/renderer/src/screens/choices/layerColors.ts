// The colour each layer a value comes from wears (DESIGN.md, "Where a
// choice's value comes from"), as each part of a row takes it.
import type { Kind } from "@/view/choices";

export const kindText: Record<Kind, string> = {
  download: "text-primary",
  profile: "text-layer-profile",
  builtin: "text-layer-builtin",
  defaults: "text-layer-defaults",
  automatic: "text-muted-foreground",
};

export const kindStripe: Record<Kind, string> = {
  download: "border-s-primary",
  profile: "border-s-layer-profile",
  builtin: "border-s-layer-builtin",
  defaults: "border-s-layer-defaults",
  automatic: "border-s-transparent",
};

export const kindDot: Record<Kind, string> = {
  download: "bg-primary",
  profile: "bg-layer-profile",
  builtin: "bg-layer-builtin",
  defaults: "bg-layer-defaults",
  automatic: "bg-muted-foreground/50",
};

// A row the download's question asks wears Needs you's amber, no layer's colour.
export const toneText = { ...kindText, asked: "text-warning" } as const;
export const toneStripe = { ...kindStripe, asked: "border-s-warning" } as const;
export const toneDot = { ...kindDot, asked: "bg-warning" } as const;
