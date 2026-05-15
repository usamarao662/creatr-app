"use client";

import type { CreatorRenderControls, CreatorRenderIntensityId } from "@/lib/project/brief";

type Props = {
  value: CreatorRenderControls;
  onChange: (next: CreatorRenderControls) => void;
  onSavePreset: () => void;
  onReset: () => void;
  onRenderPreviewAgain: () => void;
  disabled?: boolean;
  renderBusy?: boolean;
  canRender?: boolean;
};

const INTENSITY_OPTIONS: { id: CreatorRenderIntensityId; label: string }[] = [
  { id: "subtle", label: "Subtle" },
  { id: "balanced", label: "Balanced" },
  { id: "aggressive", label: "Aggressive" },
];

function ToggleRow(props: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label className="flex cursor-pointer items-start justify-between gap-3 rounded-xl border border-white/[0.07] bg-black/30 px-3 py-2.5">
      <span>
        <span className="text-sm text-zinc-200">{props.label}</span>
        {props.hint ? <span className="mt-0.5 block text-[11px] leading-snug text-zinc-500">{props.hint}</span> : null}
      </span>
      <input
        type="checkbox"
        className="mt-1 h-4 w-4 shrink-0 rounded border-white/20 bg-black/50"
        checked={props.checked}
        disabled={props.disabled}
        onChange={(e) => props.onChange(e.target.checked)}
      />
    </label>
  );
}

export function CreatorControlPanel(props: Props) {
  const { value: c, onChange, onSavePreset, onReset, onRenderPreviewAgain, disabled, renderBusy, canRender } = props;
  const patch = (p: Partial<CreatorRenderControls>) => onChange({ ...c, ...p });

  return (
    <section className="overflow-hidden rounded-3xl border border-white/[0.08] bg-gradient-to-b from-zinc-900/45 to-black/55 p-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] md:p-7">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-zinc-500">Before you render</p>
          <h2 className="mt-1 text-lg font-semibold tracking-tight text-white md:text-xl">Creator control panel</h2>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={disabled}
            onClick={onSavePreset}
            className="rounded-full border border-white/12 bg-white/[0.06] px-4 py-2 text-xs font-semibold text-zinc-100 transition hover:bg-white/[0.1] disabled:opacity-40"
          >
            Save preset
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={onReset}
            className="rounded-full border border-white/10 bg-transparent px-4 py-2 text-xs font-medium text-zinc-400 transition hover:border-white/18 hover:text-zinc-200 disabled:opacity-40"
          >
            Reset to default
          </button>
          <button
            type="button"
            disabled={disabled || !canRender || renderBusy}
            onClick={onRenderPreviewAgain}
            className="rounded-full border border-cyan-400/30 bg-cyan-500/10 px-4 py-2 text-xs font-semibold text-cyan-50 transition hover:bg-cyan-500/15 disabled:opacity-40"
          >
            {renderBusy ? "Rendering…" : "Render preview again"}
          </button>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-4">
          <div>
            <div className="mb-1.5 flex justify-between text-xs text-zinc-400">
              <span>Caption size</span>
              <span className="tabular-nums text-zinc-500">{c.captionSizePercent}%</span>
            </div>
            <input
              type="range"
              min={70}
              max={130}
              step={1}
              value={c.captionSizePercent}
              disabled={disabled}
              onChange={(e) => patch({ captionSizePercent: Number(e.target.value) })}
              className="w-full accent-cyan-400"
            />
          </div>
          <div>
            <div className="mb-1.5 flex justify-between text-xs text-zinc-400">
              <span>Caption position</span>
              <span className="text-zinc-500">Lower — Higher</span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={c.captionPositionPercent}
              disabled={disabled}
              onChange={(e) => patch({ captionPositionPercent: Number(e.target.value) })}
              className="w-full accent-cyan-400"
            />
          </div>
          <div>
            <div className="mb-1.5 flex justify-between text-xs text-zinc-400">
              <span>Music volume</span>
              <span className="tabular-nums text-zinc-500">{c.musicVolumePercent}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={c.musicVolumePercent}
              disabled={disabled}
              onChange={(e) => patch({ musicVolumePercent: Number(e.target.value) })}
              className="w-full accent-violet-400"
            />
          </div>
          <div>
            <div className="mb-1.5 flex justify-between text-xs text-zinc-400">
              <span>Original audio (dialogue)</span>
              <span className="tabular-nums text-zinc-500">{c.dialogueVolumePercent}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={c.dialogueVolumePercent}
              disabled={disabled}
              onChange={(e) => patch({ dialogueVolumePercent: Number(e.target.value) })}
              className="w-full accent-violet-400"
            />
          </div>
        </div>

        <div className="space-y-4">
          <div>
            <p className="mb-2 text-xs font-medium text-zinc-400">Render intensity</p>
            <div className="flex flex-wrap gap-2">
              {INTENSITY_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  disabled={disabled}
                  onClick={() => patch({ renderIntensity: opt.id })}
                  className={
                    c.renderIntensity === opt.id
                      ? "rounded-full border border-cyan-400/40 bg-cyan-500/15 px-4 py-2 text-xs font-semibold text-cyan-50"
                      : "rounded-full border border-white/10 bg-black/30 px-4 py-2 text-xs font-medium text-zinc-400 transition hover:border-white/18 hover:text-zinc-200"
                  }
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <p className="mt-2 text-[11px] leading-relaxed text-zinc-500">
              Subtle softens zooms and lengthens fades; aggressive tightens pacing slightly.
            </p>
          </div>
          <div className="space-y-2">
            <ToggleRow
              label="Dead-time removal"
              hint="Trims long silence on talking head & fast social reels when transcript timing allows."
              checked={c.deadTimeRemoval}
              disabled={disabled}
              onChange={(v) => patch({ deadTimeRemoval: v })}
            />
            <ToggleRow
              label="Advanced captions"
              hint="Keyword emphasis in burned-in subtitles when the render decision engine is enabled."
              checked={c.advancedCaptions}
              disabled={disabled}
              onChange={(v) => patch({ advancedCaptions: v })}
            />
            <ToggleRow
              label="Viral psychology layer"
              hint="Adds psychology-informed zooms and pause hints when the decision engine is enabled."
              checked={c.viralPsychology}
              disabled={disabled}
              onChange={(v) => patch({ viralPsychology: v })}
            />
          </div>
        </div>
      </div>
    </section>
  );
}
