/**
 * Human psychology & viral-intelligence heuristics (pattern-based, no creator copying).
 * All scores are 0–1 proxies from text signals — not clinical or guaranteed predictive.
 */

import type { TranscriptSegment, VideoAnalysis, VideoContentType } from "@/lib/project/brief";

export const VIRAL_TRIGGER_IDS = [
  "curiosity",
  "emotion",
  "identity",
  "surprise",
  "relatability",
  "tension",
  "aspiration",
  "reward",
  "transformation",
  "vulnerability",
  "humor",
  "novelty",
] as const;

export type ViralTriggerId = (typeof VIRAL_TRIGGER_IDS)[number];

export type ViralTriggerScores = Record<ViralTriggerId, number>;

export const EMOTION_AXIS_IDS = [
  "hope",
  "sadness",
  "humor",
  "awe",
  "inspiration",
  "nostalgia",
  "excitement",
  "tension",
] as const;

export type EmotionAxisId = (typeof EMOTION_AXIS_IDS)[number];

export type EmotionAxisScores = Record<EmotionAxisId, number>;

export type ViralContentCategory =
  | "relatable"
  | "curiosity"
  | "transformation"
  | "emotional_storytelling"
  | "educational_entertainment"
  | "spectacle_visual"
  | "talking_head"
  | "documentary"
  | "vlog_travel"
  | "behind_the_scenes";

export type ViralPsychologySnapshot = {
  version: 1;
  triggerScores: ViralTriggerScores;
  emotionScores: EmotionAxisScores;
  primaryCategory: ViralContentCategory;
  secondaryCategories: ViralContentCategory[];
  strongestEmotionalAngle: string;
  strongestShareableMoment: string;
  strongestCuriosityHook: string;
  strongestRelatableLine: string;
  bestHookCandidate: string;
  alternateHooks: string[];
  strongestOpeningVisualCue: string;
  strongestCaptionOpening: string;
  curiosityPayoffHints: string[];
  /** 0–1 shareability proxy */
  shareabilityScore: number;
  /** 0–1 composite “viral structure” proxy */
  viralPotentialScore: number;
  /** Rough output-time ratio (0–1) for strongest shareable beat when timestamps unknown */
  shareableBeatOutputRatio: number;
  /** Optional hints for edutainment / structure (forward-compatible) */
  editingModeHints?: string[];
  /** How this snapshot was produced */
  source: "heuristic" | "parsed_client";
};

function clamp01(x: number): number {
  return Math.min(1, Math.max(0, x));
}

function countMatches(blob: string, re: RegExp): number {
  const flags = re.flags.includes("g") ? re.flags : `${re.flags}g`;
  const r = new RegExp(re.source, flags);
  let n = 0;
  let x: RegExpExecArray | null;
  while ((x = r.exec(blob)) !== null) {
    n += 1;
    if (x[0].length === 0) r.lastIndex += 1;
  }
  return n;
}

function scoreFromRegex(blob: string, re: RegExp, weight = 0.14): number {
  const c = countMatches(blob, re);
  return clamp01(0.12 + c * weight);
}

function joinTranscript(
  transcript: string | null | undefined,
  segments: TranscriptSegment[] | null | undefined,
): string {
  let t = typeof transcript === "string" ? transcript.trim() : "";
  if (!t && segments?.length) {
    t = segments.map((s) => s.text.trim()).join(" ");
  }
  return t;
}

function firstSentence(text: string, maxLen = 120): string {
  const s = text.trim().replace(/\s+/g, " ");
  if (!s) return "";
  const cut = s.slice(0, maxLen);
  const dot = cut.search(/[.!?]\s/);
  return dot > 24 ? cut.slice(0, dot + 1).trim() : cut.trim();
}

const TRIGGER_RES: Record<ViralTriggerId, RegExp> = {
  curiosity: /\b(why|how|what if|secret|wait|nobody tells|you won'?t believe|truth|guess|until|unless)\b/i,
  emotion: /\b(love|hate|cry|tears|heart|scared|proud|together|miss you|finally|never thought)\b/i,
  identity: /\b(as a|people like us|if you'?re|growing up|immigrant|mom|dad|culture|who else)\b/i,
  surprise: /\b(wtf|no way|plot twist|actually|turns out|i never|shocked|unexpected)\b/i,
  relatability: /\b(relatable|same|mood|literally me|anyone else|struggle|adulting|lonely|anxiety|awkward)\b/i,
  tension: /\b(but|until|unless|stakes|risk|wrong|failed|problem|vs|versus|fight)\b/i,
  aspiration: /\b(dream|goal|level up|millionaire|success|manifest|future|become)\b/i,
  reward: /\b(free|hack|tip|save|result|proof|before and after|won|prize)\b/i,
  transformation: /\b(before|after|used to|now i|journey|lost \d|gained|quit|started)\b/i,
  vulnerability: /\b(honest|truth is|embarrass|ashamed|scared to say|therapy|mental health|depressed)\b/i,
  humor: /\b(lol|funny|joke|dead|comedy|skit|ironic|sarcasm)\b/i,
  novelty: /\b(first time|never seen|weird|insane|crazy|oddly satisfying|rare)\b/i,
};

const EMOTION_RES: Record<EmotionAxisId, RegExp> = {
  hope: /\b(hope|better|tomorrow|heal|believe|chance|light at)\b/i,
  sadness: /\b(sad|cry|miss|loss|lonely|hurt|grief|goodbye)\b/i,
  humor: /\b(lol|haha|funny|joke|comedy|lmao)\b/i,
  awe: /\b(wow|insane|unreal|massive|huge|cosmic|nature)\b/i,
  inspiration: /\b(inspire|motivat|you can|never give|go get|grind)\b/i,
  nostalgia: /\b(remember|back when|2000s|childhood|throwback|used to be)\b/i,
  excitement: /\b(omg|let'?s go|hype|excited|can'?t wait|drop)\b/i,
  tension: /\b(wait|hold on|but|unless|stakes|danger|wrong)\b/i,
};

function mapContentTypeToCategory(ct: VideoContentType | null | undefined): ViralContentCategory | null {
  if (!ct) return null;
  const m: Partial<Record<VideoContentType, ViralContentCategory>> = {
    educational: "educational_entertainment",
    "talking head": "talking_head",
    documentary: "documentary",
    travel: "vlog_travel",
    vlog: "vlog_travel",
    cinematic: "spectacle_visual",
    lifestyle: "relatable",
    food: "relatable",
    product: "curiosity",
    "gym/fitness": "transformation",
    "comedy/skit": "relatable",
    unknown: "relatable",
  };
  return m[ct] ?? "relatable";
}

export type ViralPsychologyInferInput = {
  editingPrompt: string;
  transcript?: string | null;
  transcriptSegments?: TranscriptSegment[] | null;
  videoContentType?: VideoContentType | null;
  analysisExplanation?: string | null;
  visualNotes?: string | null;
  audioTranscriptNotes?: string | null;
};

export function inferViralPsychologySnapshot(inp: ViralPsychologyInferInput): ViralPsychologySnapshot {
  const tx = joinTranscript(inp.transcript, inp.transcriptSegments);
  const blob = [
    inp.editingPrompt,
    tx,
    inp.analysisExplanation,
    inp.visualNotes,
    inp.audioTranscriptNotes,
  ]
    .filter(Boolean)
    .join("\n")
    .slice(0, 24_000);

  const triggerScores = {} as ViralTriggerScores;
  for (const id of VIRAL_TRIGGER_IDS) {
    triggerScores[id] = scoreFromRegex(blob, TRIGGER_RES[id], 0.12);
  }

  const emotionScores = {} as EmotionAxisScores;
  for (const id of EMOTION_AXIS_IDS) {
    emotionScores[id] = scoreFromRegex(blob, EMOTION_RES[id], 0.11);
  }

  const fromType = mapContentTypeToCategory(inp.videoContentType ?? null);
  const rankedTriggers = [...VIRAL_TRIGGER_IDS].sort((a, b) => triggerScores[b] - triggerScores[a]);
  const topT = rankedTriggers[0] ?? "curiosity";
  const secondT = rankedTriggers[1] ?? "emotion";

  const categoryVotes: Partial<Record<ViralContentCategory, number>> = {};
  const bump = (c: ViralContentCategory, w: number) => {
    categoryVotes[c] = (categoryVotes[c] ?? 0) + w;
  };

  if (fromType) bump(fromType, 1.15);
  if (triggerScores.curiosity > 0.42) bump("curiosity", 0.9 + triggerScores.curiosity * 0.5);
  if (triggerScores.relatability > 0.42 || triggerScores.vulnerability > 0.42) bump("relatable", 0.85);
  if (triggerScores.transformation > 0.42 || triggerScores.reward > 0.42) bump("transformation", 0.75);
  if (triggerScores.emotion > 0.48 && triggerScores.tension > 0.38) bump("emotional_storytelling", 0.9);
  if (inp.videoContentType === "educational") bump("educational_entertainment", 1.2);
  if (triggerScores.novelty > 0.48 && triggerScores.surprise > 0.4) bump("spectacle_visual", 0.65);
  if (/behind.?the.?scenes|bts|set life|crew/i.test(blob)) bump("behind_the_scenes", 1.1);

  const primaryCategory = (Object.entries(categoryVotes).sort((a, b) => b[1] - a[1])[0]?.[0] ??
    fromType ??
    "relatable") as ViralContentCategory;

  const secondaryCategories = (Object.entries(categoryVotes) as [ViralContentCategory, number][])
    .filter(([c]) => c !== primaryCategory)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([c]) => c);

  const lines = tx
    .split(/(?<=[.!?])\s+/)
    .map((l) => l.trim())
    .filter((l) => l.length > 8);
  const qLine = lines.find((l) => /\?/.test(l)) ?? lines[0] ?? inp.editingPrompt.trim().slice(0, 140);
  const relLine =
    lines.find((l) => TRIGGER_RES.relatability.test(l) || TRIGGER_RES.vulnerability.test(l)) ??
    lines[1] ??
    qLine;

  const bestHook =
    firstSentence(qLine || inp.editingPrompt, 100) ||
    firstSentence(inp.editingPrompt, 100) ||
    "—";

  const alternates = lines
    .filter((l) => l !== bestHook && (/\?/.test(l) || TRIGGER_RES.surprise.test(l) || TRIGGER_RES.curiosity.test(l)))
    .slice(0, 3)
    .map((l) => firstSentence(l, 90));

  const curiosityHints = lines
    .filter((l) => TRIGGER_RES.curiosity.test(l) || TRIGGER_RES.tension.test(l))
    .slice(0, 4)
    .map((l) => firstSentence(l, 72));

  const topEmotion = [...EMOTION_AXIS_IDS].sort((a, b) => emotionScores[b] - emotionScores[a])[0] ?? "tension";
  const strongestEmotionalAngle = `Dominant viewer axis: ${topEmotion} (text-signal proxy) with supporting triggers ${topT}, ${secondT}.`;

  const strongestShareableMoment =
    relLine && relLine.length > 12 ? firstSentence(relLine, 130) : firstSentence(qLine, 130) || "—";

  const shareabilityScore = clamp01(
    triggerScores.emotion * 0.22 +
      triggerScores.relatability * 0.2 +
      triggerScores.humor * 0.12 +
      triggerScores.reward * 0.12 +
      triggerScores.identity * 0.14 +
      triggerScores.curiosity * 0.2,
  );

  const viralPotentialScore = clamp01(
    triggerScores.curiosity * 0.18 +
      triggerScores.tension * 0.14 +
      triggerScores.emotion * 0.16 +
      triggerScores.surprise * 0.1 +
      triggerScores.transformation * 0.1 +
      triggerScores.novelty * 0.12 +
      shareabilityScore * 0.2,
  );

  const shareableBeatOutputRatio = (() => {
    if (!inp.transcriptSegments?.length || !lines.length) return 0.35;
    const best = inp.transcriptSegments.find((s) => relLine && s.text.includes(relLine.slice(0, 18)));
    if (best && inp.transcriptSegments.length) {
      const last = inp.transcriptSegments[inp.transcriptSegments.length - 1]!.end;
      if (last > 0.2) return clamp01(best.start / last);
    }
    return 0.35;
  })();

  const editingModeHints: string[] = [];
  if (primaryCategory === "educational_entertainment") {
    editingModeHints.push("compress_explanation", "visual_hook_per_beat", "avoid_lecture_pacing");
  }

  return {
    version: 1,
    triggerScores,
    emotionScores,
    primaryCategory,
    secondaryCategories,
    strongestEmotionalAngle,
    strongestShareableMoment,
    strongestCuriosityHook: firstSentence(qLine, 130) || "—",
    strongestRelatableLine: firstSentence(relLine, 130) || "—",
    bestHookCandidate: bestHook,
    alternateHooks: alternates,
    strongestOpeningVisualCue:
      (inp.visualNotes && inp.visualNotes.slice(0, 160)) ||
      "Contrast, motion, or face-first framing if present in source.",
    strongestCaptionOpening: firstSentence(bestHook, 72),
    curiosityPayoffHints: curiosityHints.length ? curiosityHints : [firstSentence(qLine, 72) || "—"],
    shareabilityScore,
    viralPotentialScore,
    shareableBeatOutputRatio,
    editingModeHints: editingModeHints.length ? editingModeHints : undefined,
    source: "heuristic",
  };
}

/** Attach heuristic psychology when missing (e.g. analysis from older clients). */
export function enrichVideoAnalysisWithPsychology(
  analysis: VideoAnalysis,
  input: { editingPrompt: string; transcript?: string | null; transcriptSegments?: TranscriptSegment[] | null },
): VideoAnalysis {
  if (analysis.psychology) return analysis;
  return {
    ...analysis,
    psychology: inferViralPsychologySnapshot({
      editingPrompt: input.editingPrompt,
      transcript: input.transcript,
      transcriptSegments: input.transcriptSegments,
      videoContentType: analysis.contentType,
      analysisExplanation: analysis.explanation,
      visualNotes: analysis.visualNotes,
      audioTranscriptNotes: analysis.audioTranscriptNotes,
    }),
  };
}

/** Compact block for director / timeline prompts. */
export function formatPsychologyForPrompt(p: ViralPsychologySnapshot | null | undefined): string {
  if (!p) return "Psychology layer: not computed for this request.";
  const t = p.triggerScores;
  const top = [...VIRAL_TRIGGER_IDS].sort((a, b) => t[b] - t[a]).slice(0, 5);
  return `Psychology & viral signals (heuristic, pattern-only — not medical or guaranteed):
Primary category: ${p.primaryCategory}. Secondary: ${p.secondaryCategories.join(", ") || "—"}.
Top triggers (0–1): ${top.map((k) => `${k}:${t[k].toFixed(2)}`).join(", ")}.
Hook candidate: ${p.bestHookCandidate}
Curiosity hook: ${p.strongestCuriosityHook}
Shareable beat (paraphrase): ${p.strongestShareableMoment}
Relatable line (paraphrase): ${p.strongestRelatableLine}
Opening caption idea: ${p.strongestCaptionOpening}
Visual opening cue: ${p.strongestOpeningVisualCue}
Shareability proxy: ${p.shareabilityScore.toFixed(2)} · Viral-structure proxy: ${p.viralPotentialScore.toFixed(2)}
Payoff / tension hints: ${p.curiosityPayoffHints.join(" | ")}
${p.editingModeHints?.length ? `Edutainment / mode hints: ${p.editingModeHints.join(", ")}` : ""}`;
}
