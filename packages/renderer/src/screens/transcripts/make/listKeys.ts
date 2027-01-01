import type { KeyboardEvent } from "react";

/**
 * Up and down through a search field and the list of buttons under it, as one
 * walk, for the element that holds both: down from the field comes to the first,
 * up from the first back to the field, and what is typed stays.
 */
export const walkList = (e: KeyboardEvent<HTMLElement>): void => {
  const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
  // A modified key, and one that picks a letter in an input method, are not ours.
  if (step === 0 || e.altKey || e.ctrlKey || e.metaKey || e.nativeEvent.isComposing) return;
  const all = [...e.currentTarget.querySelectorAll<HTMLElement>("input, li button:not(:disabled)")];
  const at = all.indexOf(e.target as HTMLElement);
  if (at === -1) return;
  e.preventDefault();
  all[at + step]?.focus();
};
