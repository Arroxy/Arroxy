/** Focuses what `to` answers once it is drawn, and only from nowhere: never from where the person went. */
export const focusFromNowhere = (to: () => HTMLElement | null | undefined) =>
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      const on = document.activeElement;
      if (on === null || on === document.body) to()?.focus({ preventScroll: true });
    }),
  );
