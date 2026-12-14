// Browser storage is a convenience, never a requirement. It can be full, disabled,
// or blocked (private browsing, strict privacy settings), and each of those throws.
// These wrappers make every read and write best-effort so a storage failure can
// never stop the app from opening or working.
function safeStorage(pick: () => Storage) {
  return {
    getItem(key: string): string | null {
      try { return pick().getItem(key); } catch { return null; }
    },
    setItem(key: string, value: string): boolean {
      try { pick().setItem(key, value); return true; } catch { return false; }
    },
    removeItem(key: string): void {
      try { pick().removeItem(key); } catch { /* Nothing to remove. */ }
    },
  };
}

export const safeLocal = safeStorage(() => window.localStorage);
export const safeSession = safeStorage(() => window.sessionStorage);
