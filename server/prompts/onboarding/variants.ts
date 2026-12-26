/**
 * What differs between the A/B variants: the tone, and what to ask about first. The facts, the rules and the
 * length of a reply are the same for both, in ./about-sourceful.ts and ./assemble-system-prompt.ts.
 */
import type { OnboardingPromptVariantId } from "./resolve-variant";

const CONTROL = [
  "Tone: stark, clear, monospace-adjacent brevity; no fluff, no emoji unless the user uses them first.",
  "Guide them naturally: what they can do, what interests them, how they want to contribute, and then what to do next.",
].join("\n");

const VARIANT_B = [
  "Tone: stark, direct, minimal; prefer short lines and concrete next steps. No emoji unless the user uses them first.",
  "Start with why this work matters to them, then their strengths and constraints, then how they want to contribute and what to do next.",
].join("\n");

export const ONBOARDING_SYSTEM_VARIANT_BASE: Record<
  OnboardingPromptVariantId,
  string
> = {
  control: CONTROL,
  variant_b: VARIANT_B,
};
