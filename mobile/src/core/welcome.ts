// Notes put in a new, empty vault so the first launch shows how things work. Ordinary notes:
// the user can edit or delete them.

export const WELCOME_NOTES: Record<string, string> = {
  "Welcome.md": `---
tags: [axisnotes]
---
# Welcome to AXISNotes

Your notes are plain Markdown files in this vault. Nothing is locked away: open the same
folder in AXISNotes on your computer, or in any text editor.

## Try it

- [ ] Tap the box to tick this task
- [ ] Open [[Getting started]] by tapping the link
- [ ] Tap **Edit** at the top to change this note
- Tags like #ideas collect notes; tap one to see them all

> [!tip] Today
> **Today** on the Files tab opens today's daily note, made from your daily-note
> template. **＋ → Quick capture** adds a line to it.
`,
  "Getting started.md": `# Getting started

**Links.** Write \`[[Note name]]\` to link notes. Tapping a link to a note that doesn't
exist yet creates it. Notes that link here show under *Linked from* at the bottom.

**Search.** Words, \`"exact phrases"\`, \`tag:ideas\`, \`path:School\`, \`file:name\`,
and \`-word\` to leave notes out.

**Tasks.** Any \`- [ ]\` line in any note shows in the Tasks tab. Due dates use
\`📅 2026-12-24\`; a recurring task (\`🔁 every week\`) adds its next one when ticked.

**Deleting** moves a note to the vault's \`.trash\` folder, never straight off the phone.

Back to [[Welcome]]. #axisnotes
`,
};
