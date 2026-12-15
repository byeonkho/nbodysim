// Storage is optional. Even accessing localStorage can throw in a restricted
// browser, and quota errors must leave the current session usable.
export function readPreference(key: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writePreference(key: string, value: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // The current choice still lives in the app's state.
  }
}
