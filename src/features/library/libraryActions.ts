import { create } from "zustand";
import { useAppStore } from "../../app/store";

// AXISLibrary's entry points for the ribbon and the command palette (T-313). Kept out of
// LibraryView so registering the commands doesn't load the view.

/** Set when "Library: Add an item" runs; the view opens its Add dialog and clears it. */
export const useLibraryRequests = create<{ pendingAdd: boolean }>(() => ({ pendingAdd: false }));

export const openLibrary = () => useAppStore.getState().setMainView("library");

export function addToLibrary() {
  useLibraryRequests.setState({ pendingAdd: true });
  openLibrary();
}
