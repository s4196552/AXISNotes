import type { AiRunRequest } from "../../ipc";
import { normalHex } from "../../app/appColors";
import type { Style } from "../../app/config";
import {
  ensureContrast,
  FONT_SUGGESTIONS,
  type FontSuggestion,
  MIN_LARGE_CONTRAST,
  styleFromPalette,
} from "../../app/palette";
import { InvalidAnswer, parseAnswer, type Schema } from "../../lib/aiJson";
import { type AiRun, askValidated, text } from "../ai/runAi";

// "Ask the Agent" in the Style editor (T-326): a vision model describes the reference image
// and proposes a Style. It goes through the Rust AI layer like every AI feature: the image's
// vault path is the request's source, so the folder's AI rules (never / local only / allowed
// models) decide whether and where it may go, and the request is logged. It uses the model
// chosen for handwriting, the vision task.

export interface StyleProposal {
  name: string;
  description: string;
  background: string;
  text: string;
  heading: string;
  font: FontSuggestion["id"];
}

const FONT_IDS = Object.keys(FONT_SUGGESTIONS) as FontSuggestion["id"][];

export const PROPOSAL_SCHEMA: Schema = {
  type: "object",
  props: {
    name: { type: "string" },
    description: { type: "string" },
    background: { type: "string" },
    text: { type: "string" },
    heading: { type: "string" },
    font: { type: "string", enum: FONT_IDS },
  },
};

const INSTRUCTIONS = `Look at this image and propose a look for a notes app page inspired by it.
Reply with only a JSON object:
{"name": "2-3 word style name", "description": "one sentence on what the image shows and its mood",
 "background": "#rrggbb page colour", "text": "#rrggbb body text colour", "heading": "#rrggbb heading colour",
 "font": one of ${FONT_IDS.map((f) => `"${f}"`).join(", ")}}
Pick colours that appear in the image. Body text must be easy to read on the background (WCAG contrast 4.5:1 or more).
"handwritten" suits chalkboards, whiteboards and sketches; "serif" paper and books; "sans" clean modern scenes; "mono" technical drawings.`;

/** The request for a proposal; `image` is base64 JPEG, `source` the image's vault path. */
export function styleAgentRequest(image: string, source: string): AiRunRequest {
  return {
    task: "handwriting",
    json: true,
    effort: "quick",
    sources: [source],
    maxOutputTokens: 400,
    messages: [
      text("system", "You are a careful visual designer. Answer in JSON."),
      {
        role: "user",
        content: [
          { type: "image", mime: "image/jpeg", data: image },
          { type: "text", text: INSTRUCTIONS },
        ],
      },
    ],
  };
}

/** The model's answer checked: valid hex colours and a known font. */
export function parseProposal(answer: string): StyleProposal {
  const p = parseAnswer<StyleProposal>(answer, PROPOSAL_SCHEMA);
  const problems = (["background", "text", "heading"] as const)
    .filter((k) => !normalHex(p[k]))
    .map((k) => `"${k}" must be a colour like #1a2b3c`);
  if (problems.length) throw new InvalidAnswer(problems);
  return {
    ...p,
    name: p.name.trim().slice(0, 40) || "Agent style",
    background: normalHex(p.background),
    text: normalHex(p.text),
    heading: normalHex(p.heading),
  };
}

/**
 * The proposal as a Style, with the image behind the page. Text and headings are made
 * readable on the background whatever the model said.
 */
export function proposalStyle(p: StyleProposal, image: string): Style {
  const text = ensureContrast(p.text, p.background);
  const heading = ensureContrast(p.heading, p.background, MIN_LARGE_CONTRAST);
  return styleFromPalette(
    p.name,
    { background: p.background, text, accent: heading, average: p.background, swatches: [] },
    FONT_SUGGESTIONS[p.font],
    image,
  );
}

/** Ask for a proposal (one retry if the answer can't be used). */
export async function askForStyle(image: string, source: string, run?: AiRun) {
  const r = await askValidated(styleAgentRequest(image, source), parseProposal, { run });
  return { proposal: r.value, result: r.result };
}
