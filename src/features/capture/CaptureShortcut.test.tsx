import { act, render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "../../app/store";
import { DEFAULT_CONFIG, useConfig } from "../../app/config";
import { useUi } from "../commands/ui";
import { CaptureShortcut } from "./CaptureShortcut";

const h = vi.hoisted(() => ({
  setShortcut: vi.fn(async (_: string) => {}),
  pressed: null as null | (() => void),
}));
vi.mock("../../ipc", async (orig) => {
  const mod = await orig<typeof import("../../ipc")>();
  return {
    ...mod,
    backend: {
      quickCapture: {
        setShortcut: h.setShortcut,
        onRequested: async (cb: () => void) => {
          h.pressed = cb;
          return () => (h.pressed = null);
        },
      },
    },
  };
});

const withShortcut = (globalShortcut: string) =>
  useConfig.setState({
    loaded: true,
    config: { ...DEFAULT_CONFIG, capture: { ...DEFAULT_CONFIG.capture, globalShortcut } },
  });

beforeEach(() => {
  h.setShortcut.mockClear();
  useUi.setState({ modal: null });
  useAppStore.setState({ vault: { root: "/v", name: "v" } as never });
});

describe("CaptureShortcut", () => {
  it("registers the vault's shortcut, follows changes and opens the capture box", async () => {
    withShortcut("Ctrl+Alt+N");
    const { unmount } = render(<CaptureShortcut />);
    await act(async () => {});
    expect(h.setShortcut).toHaveBeenLastCalledWith("Ctrl+Alt+N");
    act(() => withShortcut(""));
    expect(h.setShortcut).toHaveBeenLastCalledWith("");
    act(() => h.pressed!());
    expect(useUi.getState().modal).toEqual({ kind: "capture" });
    unmount();
    expect(h.pressed).toBeNull();
  });
});
