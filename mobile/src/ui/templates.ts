import { BUILTIN_TEMPLATES, promptsIn, renderTemplate } from "@axis/features/templates/templates";
import { templateNotes } from "../core/editing";
import type { Vault } from "../core/vault";
import type { Menu, PromptRequest } from "./Dialogs";

export interface Rendered {
  text: string;
  cursor: number;
}

/**
 * Pick a template (the vault's template notes, then the built-ins), answer its
 * `{{prompt:…}}` questions one at a time, and hand the rendered text to `done`.
 */
export function chooseTemplate(
  vault: Vault,
  dialogs: { showMenu: (m: Menu) => void; ask: (p: PromptRequest) => void },
  title: string,
  done: (rendered: Rendered) => Promise<void> | void,
  onError: (message: string) => void,
) {
  const use = async (body: string) => {
    const questions = promptsIn(body);
    const answers: Record<string, string> = {};
    const step = async (i: number): Promise<void> => {
      if (i >= questions.length) {
        await done(renderTemplate(body, { title, now: new Date(), answers }));
        return;
      }
      const q = questions[i]!;
      dialogs.ask({
        title: q,
        confirm: i === questions.length - 1 ? "Done" : "Next",
        onSubmit: async (value) => {
          answers[q] = value;
          await step(i + 1);
        },
      });
    };
    await step(0);
  };
  const run = (body: () => Promise<string> | string) => () =>
    void Promise.resolve()
      .then(body)
      .then(use)
      .catch((e: unknown) => onError(e instanceof Error ? e.message : String(e)));
  const user = templateNotes(vault.index, vault.config.templatesFolder);
  dialogs.showMenu({
    title: "Template",
    actions: [
      ...user.map((t) => ({ label: t.name, onPress: run(() => vault.read(t.path)) })),
      ...BUILTIN_TEMPLATES.filter((t) => t.id !== "builtin:daily").map((t) => ({
        label: user.some((u) => u.name === t.name) ? `${t.name} (built-in)` : t.name,
        onPress: run(() => t.body),
      })),
    ],
  });
}
