"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import {
  clearTrackedRenderProjectId,
  readTrackedRenderProjectId,
  writeTrackedRenderProjectId,
} from "@/lib/project/brief";
import type { ProjectRenderSnapshot, ProjectRenderStatus } from "@/lib/project/render-queue";
import { isActiveRenderStatus, renderStatusLabel } from "@/lib/project/render-queue";

export type ProjectRenderPollState = ProjectRenderSnapshot & {
  projectId: string | null;
  label: string;
  active: boolean;
  loading: boolean;
};

const IDLE: ProjectRenderPollState = {
  projectId: null,
  status: "idle",
  progress: 0,
  error: null,
  outputPath: null,
  detail: null,
  updatedAt: null,
  label: "",
  active: false,
  loading: false,
};

const POLL_MS_ACTIVE = 2500;
const POLL_MS_IDLE = 8000;

type ApiRenderStatus = {
  ok: boolean;
  projectId?: string;
  status?: ProjectRenderStatus;
  progress?: number;
  error?: string | null;
  outputPath?: string | null;
  detail?: string | null;
  updatedAt?: string | null;
  label?: string;
  active?: boolean;
};

export function useProjectRenderPoll(projectId: string | null | undefined): ProjectRenderPollState {
  const [state, setState] = useState<ProjectRenderPollState>({ ...IDLE, projectId: projectId ?? null });
  const trackedRef = useRef<string | null>(null);

  const resolvePollId = useCallback((): string | null => {
    const explicit = projectId?.trim();
    if (explicit) return explicit;
    return readTrackedRenderProjectId();
  }, [projectId]);

  const poll = useCallback(async () => {
    const id = resolvePollId();
    if (!id) {
      setState({ ...IDLE, projectId: null });
      return;
    }
    setState((prev) => ({ ...prev, projectId: id, loading: prev.projectId !== id }));
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(id)}/render-status`, {
        cache: "no-store",
      });
      const data = (await res.json()) as ApiRenderStatus;
      if (!res.ok || !data.ok) {
        setState((prev) => ({
          ...prev,
          projectId: id,
          loading: false,
        }));
        return;
      }
      const status = data.status ?? "idle";
      const active = data.active ?? isActiveRenderStatus(status);
      setState({
        projectId: id,
        status,
        progress: data.progress ?? 0,
        error: data.error ?? null,
        outputPath: data.outputPath ?? null,
        detail: data.detail ?? null,
        updatedAt: data.updatedAt ?? null,
        label: data.label ?? renderStatusLabel(status),
        active,
        loading: false,
      });
      if (!active && (status === "completed" || status === "failed" || status === "idle")) {
        if (readTrackedRenderProjectId() === id) {
          clearTrackedRenderProjectId();
        }
      }
    } catch {
      setState((prev) => ({ ...prev, projectId: id, loading: false }));
    }
  }, [resolvePollId]);

  useEffect(() => {
    trackedRef.current = resolvePollId();
    void poll();
  }, [poll, resolvePollId]);

  useEffect(() => {
    const id = state.projectId;
    const interval = state.active ? POLL_MS_ACTIVE : id ? POLL_MS_IDLE : 0;
    if (!interval || !id) return;
    const t = window.setInterval(() => void poll(), interval);
    return () => window.clearInterval(t);
  }, [poll, state.active, state.projectId]);

  return state;
}

/** Mark a project as background-rendering so the shell poll keeps running after navigation. */
export function trackBackgroundRender(projectId: string): void {
  writeTrackedRenderProjectId(projectId);
}
