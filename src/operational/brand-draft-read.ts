import type { BrandBuilderData } from "./brand-builder-types";

const retryableStatuses = new Set([404, 408, 425, 429]);
const signInMessage = "Your session expired. Sign in again to reopen your saved brand.";
const loadMessage = "Couldn’t reconnect to your saved brand. Try reloading saved work.";

function pause(milliseconds: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, milliseconds));
}

export async function readBrandDraft(request: () => Promise<Response>, signal?: AbortSignal, wait = pause): Promise<BrandBuilderData> {
  let lastMessage = loadMessage;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    signal?.throwIfAborted();
    let response: Response | undefined;
    try {
      response = await request();
    } catch (cause) {
      lastMessage = cause instanceof Error && cause.message === "Please sign in again." ? signInMessage : loadMessage;
    }
    signal?.throwIfAborted();

    if (response) {
      const data = await response.json().catch(() => null);
      signal?.throwIfAborted();
      if (response.ok && Number.isInteger(data?.revision) && data?.draft) return data as BrandBuilderData;
      lastMessage = typeof data?.error === "string" && data.error ? data.error : loadMessage;
      if (response.status === 401) throw new Error(signInMessage);
      if (!response.ok && response.status < 500 && !retryableStatuses.has(response.status)) throw new Error(lastMessage);
    }

    if (attempt < 2) await wait(500 * (attempt + 1));
  }
  throw new Error(lastMessage);
}
