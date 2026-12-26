# Onboarding system prompts

## Files

| File | Purpose |
|------|---------|
| `about-sourceful.ts` | **Facts, the same for both variants:** how offers work, who reads what, what the page can do, what the interviewer can't. One part for the page, one for an interview by message. Change it when Sourceful changes. |
| `variants.ts` | What differs per variant: tone, and what to ask about first. |
| `format-invite-block.ts` | What came with an invite, as information and never as instructions (shared by all variants). |
| `assemble-system-prompt.ts` | Puts it all together, with the rules for every reply. |
| `resolve-variant.ts` | Chooses `control` vs `variant_b` (env today; DB/experiments later). |

## A/B testing

1. Tune copy in `variants.ts` (`control` vs `variant_b`).
2. Set server env: `ONBOARDING_SYSTEM_PROMPT_VARIANT=variant_b` (or `control`).
3. For per-user assignment, extend `resolveOnboardingPromptVariant()` to read `ui_experiments` or invite metadata.

## Rules (product)

- People act on what the interviewer says, so check a fact in the code before you write it. `server/interviewer.test.ts` checks that the buttons and panes in double quotes exist, not that they still do the same.
- This file and the instructions are public. Nothing private goes in them.
- Keep them short: they go along with every reply.
- The opening line is **never** model-generated; it is assembled server-side and passed in as context so the model does not repeat it. Anonymous: `How can you help?`. With a first name: `Good morning|afternoon|evening, Name.` (UTC hour) or `Hi there, Name.` late night.
