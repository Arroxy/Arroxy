// Why a model's files couldn't be got, in words.
import { noticeWhy } from "@arroxy/client/text";
import { useText } from "@/i18n";

/**
 * In the core's words, but for those it has for a download, which waits and
 * tries again by itself; a model does neither.
 */
export function useModelWhy() {
  const x = useText();
  return (failure: { readonly code: string; readonly params?: unknown }): string | undefined => {
    if (failure.code === "tool_retry") return x.t("settings.models.noServer");
    if (failure.code === "no_connection") return x.t("settings.models.noAnswer");
    if (failure.code === "drive_failed") return x.t("settings.models.notSaved");
    const need = (failure.params as { readonly need?: unknown } | undefined)?.need;
    if (failure.code === "folder_full" && need !== undefined)
      return x.t("settings.models.noRoom", { size: x.bytes(Number(need)) });
    const said = noticeWhy({ params: { reason: failure } });
    return said && "reason" in said ? x.code(said.kind, said.reason) : undefined;
  };
}
