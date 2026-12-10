import { requireOptionalNativeModule } from "expo";

// AI keys and requests (android/…/AxisAiModule.kt, ios/AxisAiModule.swift). Null in Expo Go
// and the web preview, where no key can be saved.
interface AxisAiModule {
  endpoint(url: string): { origin: string; local: boolean; problem: string };
  setKey(id: string, endpoint: string, key: string): Promise<void>;
  keyOrigin(id: string): Promise<string | null>;
  deleteKey(id: string): Promise<void>;
  send(request: {
    url: string;
    method: string;
    headers: Record<string, string>;
    body?: string;
    keyId: string | null;
    auth: string;
    timeoutMs?: number;
  }): Promise<{ status: number; body: string }>;
}

export const AxisAi = requireOptionalNativeModule<AxisAiModule>("AxisAi");
