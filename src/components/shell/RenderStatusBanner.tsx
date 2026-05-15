"use client";

import Link from "next/link";

import { useProjectRenderPoll } from "@/hooks/use-project-render-poll";
import { readActiveProjectId } from "@/lib/project/brief";

export function RenderStatusBanner() {
  const activeProjectId = readActiveProjectId();
  const render = useProjectRenderPoll(activeProjectId);

  if (!render.projectId || (!render.active && render.status !== "failed")) {
    return null;
  }

  const isFailed = render.status === "failed";

  return (
    <div
      className={`mb-6 flex flex-col gap-3 rounded-2xl border px-4 py-3 sm:flex-row sm:items-center sm:justify-between ${
        isFailed
          ? "border-rose-500/30 bg-rose-950/35"
          : "border-violet-400/25 bg-violet-950/30"
      }`}
      role="status"
      aria-live="polite"
    >
      <div className="min-w-0">
        <p className={`text-sm font-medium ${isFailed ? "text-rose-100" : "text-violet-50"}`}>
          {isFailed ? "Export failed" : render.label || "Rendering…"}
        </p>
        {render.detail && !isFailed ? (
          <p className="mt-0.5 truncate text-xs text-violet-200/70">{render.detail}</p>
        ) : null}
        {isFailed && render.error ? (
          <p className="mt-0.5 line-clamp-2 text-xs text-rose-100/80">{render.error}</p>
        ) : null}
      </div>
      {!isFailed ? (
        <div className="flex shrink-0 items-center gap-3">
          <div className="h-1.5 w-28 overflow-hidden rounded-full bg-white/10">
            <div
              className="h-full rounded-full bg-violet-400 transition-all duration-500"
              style={{ width: `${Math.max(4, render.progress)}%` }}
            />
          </div>
          <span className="text-xs tabular-nums text-violet-200/80">{render.progress}%</span>
        </div>
      ) : (
        <Link href="/preview" className="btn-secondary shrink-0 px-3 py-1.5 text-xs">
          Open preview
        </Link>
      )}
    </div>
  );
}
