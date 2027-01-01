// The marks of the AI services and of the makers of their models, in the
// colours each is known by, or in the text's where a mark has none.
//
// The drawings in marks/ are Lobe Icons' (MIT, github.com/lobehub/lobe-icons),
// whose notice is in components/brand-icons.tsx.  Codex wears OpenAI's and Claude Code Claude's.
// A maker with none here gets no mark, never another's; Gemma wears Google's,
// its own being too thin to read this small.
import type { ReactNode } from "react";
import { Server } from "lucide-react";
import type { AiModel, AiService } from "@/store";
import { cn } from "@/lib/utils";

const files = import.meta.glob<string>("./marks/*.svg", {
  eager: true,
  query: "?url",
  import: "default",
});

const services: Readonly<Record<string, string>> = {
  claude: "claude-color",
  codex: "openai",
  opencode: "opencode",
  ollama: "ollama",
  lmstudio: "lmstudio",
  openai: "openai",
  anthropic: "anthropic",
  openrouter: "openrouter",
};
// By how a model's own name starts, after the maker's folder that OpenRouter,
// OpenCode and LM Studio put before it.
const makers: ReadonlyArray<readonly [RegExp, string]> = [
  [/^claude/i, "claude-color"],
  [/^(gpt|o\d|chatgpt)/i, "openai"],
  [/^gemini/i, "gemini-color"],
  [/^gemma/i, "google-color"],
  [/^(qwen|qwq)/i, "qwen-color"],
  [/^deepseek/i, "deepseek-color"],
  [/^glm/i, "zai"],
  [/^kimi/i, "kimi"],
  [/^minimax/i, "minimax-color"],
  [/^(mistral|ministral|magistral|codestral|devstral)/i, "mistral-color"],
  [/^llama/i, "meta-color"],
  [/^grok/i, "xai"],
  [/^command/i, "cohere-color"],
];

function Mark({ file, className }: { file: string; className?: string | undefined }) {
  const url = files[`./marks/${file}.svg`];
  const look = cn("block size-4 shrink-0", className);
  if (url === undefined) return null;
  if (file.endsWith("-color")) return <img src={url} alt="" draggable={false} className={look} />;
  return (
    <span
      aria-hidden
      className={cn(look, "bg-current mask-contain mask-center mask-no-repeat")}
      style={{ maskImage: `url("${url}")` }}
    />
  );
}

/** The colours two accounts of a program are told apart by, in the order they are offered. */
export const COLOURS = {
  blue: "bg-[#3b82f6]",
  green: "bg-[#22c55e]",
  orange: "bg-[#f59e0b]",
  pink: "bg-[#ec4899]",
  purple: "bg-[#8b5cf6]",
} as const;
/** The dot of a colour; none for one that a newer core has. */
const dotOf = (colour: string | undefined): string | undefined =>
  (COLOURS as Readonly<Record<string, string>>)[colour ?? ""];

const Coloured = ({
  colour,
  className,
  children,
}: {
  colour: AiService["colour"];
  className?: string | undefined;
  children: ReactNode;
}) =>
  dotOf(colour) === undefined ? (
    children
  ) : (
    <span className={cn("relative block size-4 shrink-0", className)}>
      {children}
      <i
        aria-hidden
        className={cn(
          "absolute -end-0.5 -bottom-0.5 size-2 rounded-full ring-2 ring-background",
          dotOf(colour),
        )}
      />
    </span>
  );

/** The mark of the service with this id; a plain server for one that has none. */
export function IdMark({ id, className }: { id: string; className?: string | undefined }) {
  const file = services[id];
  return file === undefined ? (
    <Server aria-hidden className={cn("size-4 shrink-0", className)} />
  ) : (
    <Mark file={file} className={className} />
  );
}
/** A service's mark, with its colour where it has one; a plain server for an address the person added. */
export function ServiceMark({ s, className }: { s: AiService; className?: string }) {
  return (
    <Coloured colour={s.colour} className={className}>
      <IdMark id={s.program ?? s.ref.id} className={className} />
    </Coloured>
  );
}

const makerOf = (m: AiModel): string | undefined => {
  const words = [m.name, m.id].map((w) => w.split(/[/:]\s*/));
  return makers.find(([starts]) => words.some((w) => w.some((part) => starts.test(part))))?.[1];
};
/** A model's mark: its maker's, else its service's. */
export function ModelMark({ m, of, className }: { m: AiModel; of: AiService; className?: string }) {
  const maker = makerOf(m);
  return maker === undefined ? (
    <ServiceMark s={of} {...(className === undefined ? {} : { className })} />
  ) : (
    <Coloured colour={of.colour} className={className}>
      <Mark file={maker} className={className} />
    </Coloured>
  );
}
