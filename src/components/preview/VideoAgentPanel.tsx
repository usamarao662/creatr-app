"use client";

import { useCallback, useMemo, useState } from "react";

import type { ProjectBrief } from "@/lib/project/brief";

import type { AgentProgressEvent, AgentStepId } from "@/lib/agent/video-agent-workflow";
import type { RenderFailureDiagnosticsPayload } from "@/lib/render/render-failure-diagnostics";

const STEP_ORDER: { id: AgentStepId; label: string }[] = [
  { id: "validate", label: "Check video" },
  { id: "transcribe", label: "Transcribe" },
  { id: "analyze", label: "Analyze" },
  { id: "director", label: "Director plan" },
  { id: "timeline", label: "Edit timeline" },
  { id: "render", label: "Render" },
];

type StepStatus = "pending" | "running" | "skipped" | "done" | "failed";

function initialStepMap(): Record<AgentStepId, StepStatus> {
  const m = {} as Record<AgentStepId, StepStatus>;
  for (const { id } of STEP_ORDER) m[id] = "pending";
  return m;
}

function isDiagnosticsPayload(v: unknown): v is RenderFailureDiagnosticsPayload {
  return (
    typeof v === "object" &&
    v !== null &&
    Array.isArray((v as { attempts?: unknown }).attempts) &&
    typeof (v as { suggestedFix?: unknown }).suggestedFix === "string"
  );
}

export function VideoAgentPanel({
  brief,
  includePlaceholderMusic,
  onWorkflowPatch,
}: {
  brief: ProjectBrief;
  includePlaceholderMusic: boolean;
  onWorkflowPatch: (patch: Partial<ProjectBrief>) => void;
}) {
  const [instruction, setInstruction] = useState("");
  const [running, setRunning] = useState(false);
  const [stepMap, setStepMap] = useState<Record<AgentStepId, StepStatus>>(initialStepMap);
  const [currentAction, setCurrentAction] = useState<string | null>(null);
  const [renderDetail, setRenderDetail] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [doneMessage, setDoneMessage] = useState<string | null>(null);
  const [forceFullRebuild, setForceFullRebuild] = useState(false);
  const [useAiTimelineRender, setUseAiTimelineRender] = useState(false);
  const [agentDiagnostics, setAgentDiagnostics] = useState<RenderFailureDiagnosticsPayload | null>(null);
  const [agentDiagDetailsOpen, setAgentDiagDetailsOpen] = useState(false);

  const canRun = useMemo(
    () => Boolean(brief.videoStoragePaths.length) && !running,
    [brief.videoStoragePaths.length, running],
  );

  const runAgent = useCallback(async () => {
    const goal = instruction.trim();
    if (!goal && !brief.editingPrompt?.trim()) {
      setError("Add an agent instruction or ensure your project has a creative prompt.");
      return;
    }
    setRunning(true);
    setError(null);
    setDoneMessage(null);
    setCurrentAction(null);
    setRenderDetail(null);
    setAgentDiagnostics(null);
    setAgentDiagDetailsOpen(false);
    setStepMap(initialStepMap());

    const force = forceFullRebuild
      ? { transcribe: true, analyze: true, director: true, timeline: true, render: true }
      : undefined;
    const musicBed = includePlaceholderMusic || Boolean(brief.audioLibraryMusicId);

    let streamAborted = false;

    try {
      const res = await fetch("/api/agent/video-workflow", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          goal,
          brief,
          includePlaceholderMusic: musicBed,
          force,
          useAiTimelineRender,
        }),
      });

      const ct = res.headers.get("content-type") ?? "";
      if (!res.ok || !ct.includes("text/event-stream") || !res.body) {
        let msg = `Request failed (${res.status})`;
        const text = await res.text().catch(() => "");
        try {
          const j = JSON.parse(text) as { error?: string };
          if (typeof j.error === "string") msg = j.error;
        } catch {
          if (text.trim()) msg = text.slice(0, 240);
        }
        throw new Error(msg);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      const applyEvent = (data: AgentProgressEvent) => {
        if (data.type === "step") {
          setStepMap((prev) => ({ ...prev, [data.id]: data.status }));
          if (data.status === "running") {
            setCurrentAction(`${STEP_ORDER.find((s) => s.id === data.id)?.label ?? data.id}: ${data.detail ?? "…"}`);
          }
        } else if (data.type === "brief_patch") {
          onWorkflowPatch(data.patch as Partial<ProjectBrief>);
        } else if (data.type === "render_progress") {
          setRenderDetail(typeof data.detail === "string" ? data.detail : null);
          if (typeof data.stage === "string") {
            setCurrentAction(`Render · ${data.stage.replace(/_/g, " ")}`);
          }
        } else if (data.type === "done") {
          setDoneMessage(
            data.lastRenderStoragePath
              ? "Your rendered video is ready — see the Export column to preview and download."
              : "Workflow finished.",
          );
          setCurrentAction(null);
          setRenderDetail(null);
        } else if (data.type === "fatal") {
          setError(data.message);
          const raw = (data as { diagnostics?: unknown }).diagnostics;
          setAgentDiagnostics(isDiagnosticsPayload(raw) ? raw : null);
          streamAborted = true;
        }
      };

      const flushBlock = (block: string) => {
        const line = block.split("\n").find((l) => l.startsWith("data:"));
        if (!line) return;
        const payload = line.replace(/^data:\s*/, "").trim();
        if (!payload) return;
        const data = JSON.parse(payload) as AgentProgressEvent;
        applyEvent(data);
      };

      while (true) {
        const { done, value } = await reader.read();
        if (value) {
          buffer += decoder.decode(value, { stream: true });
          let sep: number;
          while ((sep = buffer.indexOf("\n\n")) >= 0) {
            const chunk = buffer.slice(0, sep).replace(/\r/g, "");
            buffer = buffer.slice(sep + 2);
            flushBlock(chunk);
            if (streamAborted) break;
          }
        }
        if (streamAborted) break;
        if (done) break;
      }
      if (!streamAborted && buffer.trim()) flushBlock(buffer.replace(/\r/g, ""));
    } catch (e) {
      if (!streamAborted) {
        setAgentDiagnostics(null);
        setAgentDiagDetailsOpen(false);
        setError(e instanceof Error ? e.message : "Agent run failed.");
      }
    } finally {
      setRunning(false);
      setCurrentAction(null);
    }
  }, [brief, instruction, includePlaceholderMusic, forceFullRebuild, useAiTimelineRender, onWorkflowPatch]);

  return (
    <section className="rounded-2xl border border-emerald-500/20 bg-gradient-to-br from-emerald-950/25 to-black/40 p-5 md:p-6">
      <div className="flex flex-col gap-1 md:flex-row md:items-center md:justify-between">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-emerald-400/90">AI Agent</p>
          <h2 className="mt-1 text-lg font-semibold text-white">Run full workflow</h2>
          <p className="mt-1 max-w-xl text-sm text-zinc-500">
            Transcribe → analyze → director run as needed. By default the agent finishes with{" "}
            <span className="text-zinc-300">Safe Render</span> (no AI Edit Timeline). Turn on advanced mode below to
            chain AI timeline rendering instead.
          </p>
          <p className="mt-2 max-w-xl text-sm text-emerald-200/85">
            Agent uses Safe Render by default for reliability.
          </p>
        </div>
      </div>

      <label className="mt-4 block text-xs font-medium text-zinc-400">
        Instruction
        <textarea
          value={instruction}
          onChange={(e) => setInstruction(e.target.value)}
          rows={3}
          disabled={running}
          placeholder='e.g. "Clean cinematic talking-head for Instagram, 30s, captions and soft music"'
          className="mt-2 w-full resize-y rounded-xl border border-white/10 bg-black/40 px-4 py-3 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-emerald-500/40 focus:outline-none disabled:opacity-50"
        />
      </label>

      <label className="mt-3 flex cursor-pointer gap-2 text-sm text-zinc-400">
        <input
          type="checkbox"
          checked={useAiTimelineRender}
          disabled={running}
          onChange={(e) => setUseAiTimelineRender(e.target.checked)}
          className="mt-0.5 h-4 w-4 shrink-0 rounded border-white/20 bg-black/50"
        />
        <span className="flex flex-col gap-0.5">
          <span className="font-medium text-zinc-300">Use AI Timeline Render</span>
          <span className="text-[11px] font-normal leading-snug text-zinc-600">
            Advanced, off by default. When off, the agent skips AI Edit Timeline and exports with Safe Render.
          </span>
        </span>
      </label>

      <label className="mt-2 flex cursor-pointer items-center gap-2 text-sm text-zinc-400">
        <input
          type="checkbox"
          checked={forceFullRebuild}
          disabled={running}
          onChange={(e) => setForceFullRebuild(e.target.checked)}
          className="h-4 w-4 rounded border-white/20 bg-black/50"
        />
        <span>Force full rebuild (re-run every step including render)</span>
      </label>

      <button
        type="button"
        disabled={!canRun}
        onClick={() => void runAgent()}
        className="mt-4 w-full rounded-xl bg-emerald-500 py-3.5 text-sm font-semibold text-emerald-950 shadow-[0_12px_40px_-16px_rgba(16,185,129,0.55)] transition hover:brightness-110 disabled:opacity-40"
      >
        {running ? "Running agent…" : "Run agent"}
      </button>

      {!brief.videoStoragePaths.length ? (
        <p className="mt-3 text-xs text-amber-200/90">Add a source clip to your project first.</p>
      ) : null}

      <ul className="mt-5 space-y-2">
        {STEP_ORDER.map(({ id, label }) => {
          const st = stepMap[id];
          const color =
            st === "done"
              ? "text-emerald-300"
              : st === "running"
                ? "text-amber-200"
                : st === "skipped"
                  ? "text-zinc-500"
                  : st === "failed"
                    ? "text-rose-300"
                    : "text-zinc-600";
          return (
            <li key={id} className="flex items-center justify-between gap-3 text-sm">
              <span className="text-zinc-300">{label}</span>
              <span className={`shrink-0 text-xs font-medium uppercase tracking-wide ${color}`}>{st}</span>
            </li>
          );
        })}
      </ul>

      {currentAction ? (
        <p className="mt-4 rounded-lg border border-white/[0.06] bg-black/30 px-3 py-2 text-xs text-zinc-300">
          <span className="font-medium text-white">Now: </span>
          {currentAction}
          {renderDetail ? <span className="mt-1 block text-zinc-500">{renderDetail}</span> : null}
        </p>
      ) : null}

      {error ? (
        <div className="mt-4 space-y-3">
          <p className="rounded-lg border border-rose-500/30 bg-rose-950/30 px-3 py-2 text-sm text-rose-100" role="alert">
            {error}
          </p>
          {agentDiagnostics ? (
            <div className="rounded-xl border border-rose-400/25 bg-rose-950/20 px-3 py-3 text-xs text-zinc-300">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-rose-200/90">Safe render diagnostics</p>
              <p className="mt-2 leading-relaxed text-zinc-200">{agentDiagnostics.suggestedFix}</p>
              <button
                type="button"
                className="mt-3 rounded-lg border border-white/12 px-3 py-1.5 text-[11px] font-medium text-zinc-400 hover:bg-white/[0.06]"
                onClick={() => setAgentDiagDetailsOpen((o) => !o)}
              >
                {agentDiagDetailsOpen ? "Hide technical details" : "Show technical details"}
              </button>
              {agentDiagDetailsOpen ? (
                <ul className="mt-3 space-y-3 border-t border-white/[0.06] pt-3">
                  {agentDiagnostics.attempts.map((a, i) => (
                    <li key={`${a.storagePath}-${i}`} className="rounded-lg border border-white/[0.06] bg-black/35 p-2.5">
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                        Attempt {i + 1} · {a.role === "proxy" ? "Primary" : "Fallback"}
                      </p>
                      <p className="mt-1 break-all font-mono text-[10px] text-zinc-500">{a.storagePath}</p>
                      {a.pipelineError ? (
                        <p className="mt-2 whitespace-pre-wrap break-words text-rose-200/90">{a.pipelineError}</p>
                      ) : null}
                      {a.normalizeStderrTail ? (
                        <pre className="mt-2 max-h-28 overflow-y-auto rounded bg-black/50 p-2 font-mono text-[10px] text-zinc-500">
                          {a.normalizeStderrTail}
                        </pre>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {doneMessage && !error ? (
        <p className="mt-4 rounded-lg border border-emerald-500/25 bg-emerald-950/25 px-3 py-2 text-sm text-emerald-100" role="status">
          {doneMessage}
        </p>
      ) : null}
    </section>
  );
}
