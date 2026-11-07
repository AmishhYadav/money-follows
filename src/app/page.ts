// Each screen RouteStack renders gets a PageContext: its stable id in the navigation model, and a
// way to tell RouteStack what its Back button does (so a screen opened from outside gets a real
// parent under it, and the edge swipe knows it may go back).

import { createContext, useContext } from 'react';

export interface BackInfo {
  /** The screen shows a back button. */
  back: boolean;
  /** Where Back goes when the screen has nothing under it. */
  backTo: string;
}

export interface PageCtx {
  id: string;
  active: boolean;
  report: (info: BackInfo) => void;
}

export const PageContext = createContext<PageCtx | null>(null);

export const usePage = () => useContext(PageContext);
