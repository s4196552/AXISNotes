import { requireOptionalNativeModule } from "expo";

// iOS only (see ios/VaultBookmarkModule.swift). Null elsewhere and in Expo Go.
interface VaultBookmarkModule {
  create(uri: string): string;
  resolve(bookmark: string): { uri: string; accessing: boolean; bookmark: string };
}

export const VaultBookmark = requireOptionalNativeModule<VaultBookmarkModule>("VaultBookmark");
