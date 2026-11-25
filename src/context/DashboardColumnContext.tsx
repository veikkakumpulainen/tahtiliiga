import { createContext, useContext } from "react";

// The wide web dashboard (home.tsx) measures its Omat ottelut column and
// shares where it sits in the window, so the match editor and its pickers
// (GroupMatches.tsx) open over that column instead of the window's center.
// Null everywhere else: phones and narrow windows keep the centered modals.
export type ColumnFrame = { left: number; width: number };

export const DashboardColumnContext = createContext<ColumnFrame | null>(null);

export function useDashboardColumn() {
  return useContext(DashboardColumnContext);
}
