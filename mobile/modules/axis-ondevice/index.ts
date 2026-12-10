import { requireOptionalNativeModule } from "expo";

// The phone's own AI model (android/…/AxisOnDeviceModule.kt: Gemini Nano through AICore;
// ios/AxisOnDeviceModule.swift: Apple Foundation Models). Null in Expo Go and the web
// preview. Each call loads what it needs and releases it before returning.
interface AxisOnDeviceModule {
  status(): Promise<unknown>;
  download(): Promise<unknown>;
  generate(request: {
    system: string;
    prompt: string;
    maxOutputTokens?: number;
  }): Promise<{ text: string; engine: string; inputTokens?: number; outputTokens?: number }>;
}

export const AxisOnDevice = requireOptionalNativeModule<AxisOnDeviceModule>("AxisOnDevice");
