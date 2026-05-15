/**
 * Shared editing philosophy for AI prompts (director + timeline).
 * Effects are secondary; emotion, curiosity, pacing, and sound lead.
 */

/** Injected into director system prompt — keeps guidance compact. */
export const DIRECTOR_PLAN_EDITING_PHILOSOPHY = `
Editing philosophy (Creatr):
- Retention comes from emotion, curiosity, and pacing — not from stacking flashy effects.
- Prioritize tension, energy, and unanswered questions over technical polish; imperfect cuts that preserve momentum beat polished boredom.
- Plan for rhythm: faster beats where energy is high; longer holds where emotion or a reveal needs room; optional silence before a punchline or payoff when the transcript supports it.
- Sound leads: transition hits, music swells/dips, and intentional silence should justify edit points before visual gimmicks.
- Remove filler, repetition, and dead air where it does not serve the story; keep pauses that build anticipation.
- Use minimal effects: zooms, whips, and caption tricks only when they sharpen emphasis, reset attention, or clarify — avoid chaotic “everything moves” editing.
`.trim();

/** Injected into edit-timeline system prompt. */
export const EDIT_TIMELINE_EDITING_PHILOSOPHY = `
Timeline philosophy:
- Vary segment length with speech energy and story beat — avoid uniform block timing unless silence is intentional.
- Map curiosity: leave hooks unresolved across a beat or two where it helps “what happens next?”
- soundMusicInstruction should tie to pacing (hits on transitions, ducking under dialogue, silence before payoff when appropriate).
- clipPurpose and pacingInstruction should call out emotional intent and when NOT to trim (tension beats, comedic pause).
- Aim to tighten roughly 20–30% of obvious dead time vs rambling source when the transcript allows — never at the cost of a deliberate emotional pause.
`.trim();
