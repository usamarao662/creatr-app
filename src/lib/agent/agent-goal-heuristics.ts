import type { ProjectBrief } from "@/lib/project/brief";
import { DEFAULT_EDIT_STYLE_PRESET, isEditStylePresetId } from "@/lib/project/edit-style-presets";

/**
 * MVP: merge a natural-language agent goal into the project brief (platform, length, style, etc.).
 * Does not call OpenAI — keyword / pattern only.
 */
export function applyAgentGoalHeuristics(goal: string, brief: ProjectBrief): ProjectBrief {
  const g = goal.toLowerCase();
  const gp = goal.trim();
  const next: ProjectBrief = { ...brief };

  if (gp) {
    const base = brief.editingPrompt?.trim() ?? "";
    next.editingPrompt = base ? `${base}\n\nAgent goal: ${gp}` : gp;
  }

  if (/instagram|ig reels|\breels\b/.test(g)) next.platform = "instagram_reels";
  if (/\btiktok\b/.test(g)) next.platform = "tiktok";
  if (/youtube\s*shorts/.test(g)) next.platform = "youtube_shorts";

  if (/\b60\b/.test(g) && /(sec|second|s)\b/.test(g)) next.lengthSec = 60;
  else if (/\b30\b/.test(g) && /(sec|second|s)\b/.test(g)) next.lengthSec = 30;
  else if (/\b15\b/.test(g) && /(sec|second|s)\b/.test(g)) next.lengthSec = 15;

  if (/talking[\s-]*head/.test(g)) next.editStylePreset = "talking_head";
  else if (/travel/.test(g) && /vlog/.test(g)) next.editStylePreset = "travel_vlog";
  else if (/documentary/.test(g)) next.editStylePreset = "documentary";
  else if (/comedy|skit/.test(g)) next.editStylePreset = "comedy_skit";
  else if (/luxury/.test(g)) next.editStylePreset = "luxury";
  else if (/product/.test(g)) next.editStylePreset = "product";
  else if (/fast\s+social|social\s+reel/.test(g)) next.editStylePreset = "fast_social_reel";

  if (/cinematic/.test(g)) next.style = "cinematic";
  else if (/documentary/.test(g)) next.style = "documentary";
  else if (/\bvlog\b/.test(g)) next.style = "vlog";
  else if (/luxury/.test(g)) next.style = "luxury";
  else if (/fast[-\s]paced|fast paced/.test(g)) next.style = "fast-paced";

  if (/clean/.test(g)) next.mood = "clean";
  else if (/dramatic/.test(g)) next.mood = "dramatic";
  else if (/energetic/.test(g)) next.mood = "energetic";
  else if (/emotional/.test(g)) next.mood = "emotional";

  if (/soft\s+music|calm\s+music|quiet\s+music|with\s+music|music\s+bed|background\s+music/.test(g)) {
    next.audioLibraryMusicId = /soft|calm|quiet/.test(g) ? "calm" : "cinematic";
  }

  if (!isEditStylePresetId(next.editStylePreset)) next.editStylePreset = brief.editStylePreset ?? DEFAULT_EDIT_STYLE_PRESET;

  return next;
}
