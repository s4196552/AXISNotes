import { useState } from "react";
import { Dialogs, type Menu, type PromptRequest } from "./Dialogs";

/** Menu and dialog state for one screen, and the element that shows them. */
export function useDialogs() {
  const [menu, setMenu] = useState<Menu | null>(null);
  const [prompt, setPrompt] = useState<PromptRequest | null>(null);
  const element = (
    <Dialogs
      menu={menu}
      prompt={prompt}
      onCloseMenu={() => setMenu(null)}
      onClosePrompt={(r) => setPrompt((p) => (p === r ? null : p))}
    />
  );
  return { showMenu: setMenu, ask: setPrompt, element };
}
