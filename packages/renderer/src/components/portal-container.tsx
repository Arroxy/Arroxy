// Where menus and hints draw their popups: the page's body, unless an
// element that fills the screen, such as a player in full screen, holds
// them, since the browser then draws nothing outside that element.
import { createContext, useContext } from "react";

export const PortalContainer = createContext<HTMLElement | null>(null);

/** The element popups go in here, or none for the page's body. */
export const usePortalContainer = () => useContext(PortalContainer) ?? undefined;

/**
 * The element popups opened inside it stay within, none for the window: the
 * Downloads panel beside Explore's page, which a popup over it would freeze
 * into a picture.
 */
export const PopupRoom = createContext<HTMLElement | null>(null);
/** What a popup's Positioner takes to stay in its `PopupRoom`. */
export const usePopupRoom = () => {
  const room = useContext(PopupRoom);
  return room === null ? {} : { collisionBoundary: room };
};
