// Open modal dialogs, newest last. A modal <dialog> sits in the top layer and makes the rest of
// the page inert, so anything that must show above it (toasts) renders inside the newest one.

import { create } from 'zustand';

export const useLayers = create<{ stack: HTMLDialogElement[] }>(() => ({ stack: [] }));

export function pushLayer(el: HTMLDialogElement) {
  useLayers.setState((s) => ({ stack: [...s.stack.filter((d) => d !== el), el] }));
}

export function popLayer(el: HTMLDialogElement) {
  useLayers.setState((s) => (s.stack.includes(el) ? { stack: s.stack.filter((d) => d !== el) } : s));
}
