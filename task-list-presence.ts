import { useSyncExternalStore } from "react";

// The task list shows failures first and in full. A popup about the same failure
// would only cover it, so notifications stay away while a list is on screen.
let shown = 0;
const listeners = new Set<() => void>();
export function taskListShown() {
  shown++; listeners.forEach(listener => listener());
  return () => { shown--; listeners.forEach(listener => listener()); };
}
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const useTaskListShown = () => useSyncExternalStore(subscribe, () => shown > 0, () => false);
