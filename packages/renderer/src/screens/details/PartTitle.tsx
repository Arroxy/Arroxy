// The heading of a part kind wherever a heading names one: the question's picture,
// sound and subtitles, and the "Why this pick" popover's. One table says each
// kind's section of the choices (its icon, the same wherever it shows) and its
// words, so no heading can name a kind another does not.
import type { Read } from "@arroxy/contract/codec";
import type { PartKind as PartKindDef } from "@arroxy/contract/values";
import { SectionIcon, type SectionId } from "@/screens/choices/SectionIcon";
import { useText } from "@/i18n";

type PartKind = Read<typeof PartKindDef>;

/**
 * Each kind the core sends for a part. `section`: its section of the choices,
 * none for a kind the question has no section for; `words`: the catalog key
 * of its heading.
 */
const parts: Readonly<Record<PartKind, { readonly section?: SectionId; readonly words: string }>> =
  {
    picture: { section: "picture", words: "formats.picture" },
    sound: { section: "sound", words: "formats.sound" },
    subtitle: { section: "subtitles", words: "picker.subtitles.name" },
    image: { words: "formats.image" },
    document: { words: "formats.document" },
    file: { words: "formats.file" },
  };

/** A part kind's icon and name; a kind a newer core sends that this window doesn't know reads as the kind itself. */
export function PartTitle({ kind }: { kind: string }) {
  const x = useText();
  const known = Object.hasOwn(parts, kind) ? parts[kind as PartKind] : undefined;
  if (known === undefined) return <>{kind}</>;
  return (
    <>
      {known.section === undefined ? null : (
        <SectionIcon id={known.section} className="me-1.5 inline-block align-text-bottom" />
      )}
      {x.t(known.words)}
    </>
  );
}
