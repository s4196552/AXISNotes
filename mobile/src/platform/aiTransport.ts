import { AxisAi } from "../../modules/axis-ai";
import { endpointInfo } from "../core/ai/endpoint";
import type { AiTransport } from "../core/ai/run";

// The phone's AI transport. With the native module (the app build), keys stay in the OS key
// store and requests that need one are sent natively. Without it (the web preview and Expo
// Go) no key can be saved, and only keyless requests are sent, with fetch.

/** Whether API keys can be saved here. */
export const canSaveKeys = AxisAi !== null;

const native = AxisAi;

export const aiTransport: AiTransport = native
  ? {
      endpoint: (url) => native.endpoint(url),
      keyOrigin: (id) => native.keyOrigin(id),
      send: (call) => native.send(call),
    }
  : {
      endpoint: endpointInfo,
      keyOrigin: async () => null,
      send: async (call) => {
        if (call.keyId) throw new Error("Keys need the AXISNotes app.");
        const why = endpointInfo(call.url).problem;
        if (why) throw new Error(why);
        const res = await fetch(call.url, {
          method: call.method,
          headers: call.headers,
          body: call.body,
          redirect: "error",
        });
        return { status: res.status, body: await res.text() };
      },
    };

/** Saves a provider's key for its current address. The key isn't kept anywhere else. */
export async function saveKey(id: string, endpoint: string, key: string): Promise<void> {
  if (!AxisAi) throw new Error("Saving keys needs the AXISNotes app (not the preview).");
  await AxisAi.setKey(id, endpoint, key);
}

export async function deleteKey(id: string): Promise<void> {
  await AxisAi?.deleteKey(id);
}
