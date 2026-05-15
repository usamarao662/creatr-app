"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";

import { createClient } from "@/lib/supabase/client";
import { VIDEO_BUCKET } from "@/lib/storage/constants";
import { clearProjectSession, readActiveProjectId } from "@/lib/project/brief";
import { startNewProjectFlow } from "@/lib/project/create-project-flow";
import { formatRelativeTime } from "@/lib/project/format-relative-time";
import { openProjectInSession } from "@/lib/project/open-project";
import {
  deleteUserProject,
  duplicateUserProject,
  listUserProjects,
  type ProjectListItem,
} from "@/lib/project/projects";

const SIGNED_THUMB_SEC = 3600;

export function ProjectsDashboard() {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const [authReady, setAuthReady] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);
  const [projects, setProjects] = useState<ProjectListItem[]>([]);
  const [thumbByProjectId, setThumbByProjectId] = useState<Record<string, string>>({});
  const [listError, setListError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [globalBusy, setGlobalBusy] = useState(false);

  const reload = useCallback(async () => {
    if (!userId) {
      setProjects([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setListError(null);
    const { projects: rows, error } = await listUserProjects(supabase, userId);
    if (error) {
      setListError(error);
      setProjects([]);
    } else {
      setProjects(rows);
    }
    setLoading(false);
  }, [supabase, userId]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (cancelled) return;
      const uid = session?.user?.id ?? null;
      setUserId(uid);
      setAuthReady(true);
    })();
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      setUserId(session?.user?.id ?? null);
    });
    return () => {
      cancelled = true;
      sub.subscription.unsubscribe();
    };
  }, [supabase]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const hasActiveRender = projects.some((p) => p.renderActive);

  useEffect(() => {
    if (!hasActiveRender) return;
    const t = window.setInterval(() => void reload(), 3000);
    return () => window.clearInterval(t);
  }, [hasActiveRender, reload]);

  useEffect(() => {
    let cancelled = false;
    const paths = projects
      .map((p) => ({ id: p.id, path: p.thumbnailStoragePath }))
      .filter((x): x is { id: string; path: string } => Boolean(x.path));

    if (paths.length === 0) {
      setThumbByProjectId({});
      return;
    }

    void (async () => {
      const next: Record<string, string> = {};
      await Promise.all(
        paths.map(async ({ id, path }) => {
          const { data, error } = await supabase.storage
            .from(VIDEO_BUCKET)
            .createSignedUrl(path, SIGNED_THUMB_SEC);
          if (!error && data?.signedUrl) next[id] = data.signedUrl;
        }),
      );
      if (!cancelled) setThumbByProjectId(next);
    })();

    return () => {
      cancelled = true;
    };
  }, [projects, supabase]);

  const onCreateProject = useCallback(async () => {
    if (!userId || globalBusy) return;
    setGlobalBusy(true);
    setListError(null);
    const result = await startNewProjectFlow(supabase, userId);
    setGlobalBusy(false);
    if (!result.ok) {
      setListError(result.error);
      return;
    }
    router.push("/upload");
    router.refresh();
  }, [globalBusy, router, supabase, userId]);

  const onOpen = useCallback(
    async (projectId: string) => {
      if (!userId || busyId) return;
      setBusyId(projectId);
      setListError(null);
      const result = await openProjectInSession(supabase, projectId, userId);
      setBusyId(null);
      if (!result.ok) {
        setListError(result.error);
        return;
      }
      router.push(result.href);
      router.refresh();
    },
    [busyId, router, supabase, userId],
  );

  const onDuplicate = useCallback(
    async (projectId: string) => {
      if (!userId || busyId) return;
      setBusyId(projectId);
      setListError(null);
      const { project, error } = await duplicateUserProject(supabase, userId, projectId);
      setBusyId(null);
      if (error || !project) {
        setListError(error ?? "Could not duplicate project.");
        return;
      }
      await reload();
    },
    [busyId, reload, supabase, userId],
  );

  const onDelete = useCallback(
    async (projectId: string, title: string) => {
      if (!userId || busyId) return;
      if (!window.confirm(`Delete “${title}”? This cannot be undone.`)) return;
      setBusyId(projectId);
      setListError(null);
      const { error } = await deleteUserProject(supabase, projectId);
      setBusyId(null);
      if (error) {
        setListError(error);
        return;
      }
      if (readActiveProjectId() === projectId) {
        clearProjectSession();
      }
      await reload();
    },
    [busyId, reload, supabase, userId],
  );

  const activeId = readActiveProjectId();

  return (
    <div className="page-shell space-y-8">
      <header className="glass reveal rounded-2xl border border-white/[0.08] p-6 md:p-8">
        <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-zinc-500">Workspace</p>
        <div className="mt-3 flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-3xl font-semibold tracking-tight text-white md:text-4xl">Recent projects</h1>
            <p className="soft-text mt-2 max-w-xl text-sm leading-relaxed md:text-base">
              Each project keeps your clips, brief, transcript, AI plans, and export settings in Supabase — not just
              this browser tab.
            </p>
          </div>
          <button
            type="button"
            disabled={!userId || globalBusy}
            onClick={() => void onCreateProject()}
            className="btn-primary shrink-0 px-6 py-3 text-sm disabled:opacity-50"
          >
            {globalBusy ? "Creating…" : "Create project"}
          </button>
        </div>
      </header>

      {listError ? (
        <div
          className="rounded-xl border border-rose-500/25 bg-rose-950/35 px-4 py-3 text-sm text-rose-100"
          role="alert"
        >
          {listError}
          <p className="mt-1 text-xs text-rose-100/80">
            If the projects table is missing, run the Supabase migration{" "}
            <code className="rounded bg-black/40 px-1 text-[10px]">20260516120000_create_projects.sql</code>.
          </p>
        </div>
      ) : null}

      {!authReady || loading ? (
        <p className="text-center text-sm text-zinc-500">Loading projects…</p>
      ) : !userId ? (
        <div className="glass rounded-2xl border border-white/[0.08] p-8 text-center">
          <p className="text-sm text-zinc-300">Sign in to create and open projects.</p>
          <div className="mt-4 flex justify-center gap-2">
            <Link href="/login" className="btn-primary px-5 py-2.5 text-sm">
              Log in
            </Link>
            <Link href="/signup" className="btn-secondary px-5 py-2.5 text-sm">
              Sign up
            </Link>
          </div>
        </div>
      ) : projects.length === 0 ? (
        <div className="glass rounded-2xl border border-dashed border-white/[0.1] p-12 text-center">
          <p className="text-sm text-zinc-400">No projects yet.</p>
          <button
            type="button"
            onClick={() => void onCreateProject()}
            disabled={globalBusy}
            className="btn-primary mt-5 px-6 py-2.5 text-sm"
          >
            Create your first project
          </button>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {projects.map((project) => {
            const thumb = thumbByProjectId[project.id];
            const isBusy = busyId === project.id;
            const isActive = activeId === project.id;
            return (
              <article
                key={project.id}
                className={`glass panel-hover reveal flex flex-col overflow-hidden rounded-2xl border bg-zinc-950/30 ${
                  isActive ? "border-violet-400/35 ring-1 ring-violet-400/20" : "border-white/[0.06]"
                }`}
              >
                <div className="relative aspect-video bg-black/50">
                  {thumb ? (
                    <video
                      className="h-full w-full object-cover"
                      src={thumb}
                      muted
                      playsInline
                      preload="metadata"
                    />
                  ) : (
                    <div className="flex h-full items-center justify-center text-[11px] font-medium uppercase tracking-[0.28em] text-zinc-600">
                      No preview
                    </div>
                  )}
                  {isActive ? (
                    <span className="absolute left-3 top-3 rounded-full bg-violet-500/25 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-violet-100">
                      Active
                    </span>
                  ) : null}
                </div>
                <div className="flex flex-1 flex-col p-5 md:p-6">
                  <h2 className="line-clamp-2 text-lg font-semibold tracking-tight text-zinc-50">{project.title}</h2>
                  <p className="soft-text mt-2 text-sm">
                    {project.clipCount} clip{project.clipCount === 1 ? "" : "s"}
                  </p>
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span
                      className={`status-pulse rounded-full px-2.5 py-1 pl-4 font-medium ${
                        project.renderActive
                          ? "bg-amber-500/20 text-amber-100"
                          : "bg-violet-500/20 text-violet-100"
                      }`}
                    >
                      {project.statusLabel}
                    </span>
                    <span className="text-zinc-500" title={project.updatedAt}>
                      {formatRelativeTime(project.updatedAt)}
                    </span>
                  </div>
                  {project.renderActive ? (
                    <div className="mt-3">
                      <div className="mb-1 flex justify-between text-[10px] text-zinc-500">
                        <span>Export progress</span>
                        <span>{project.renderProgress}%</span>
                      </div>
                      <div className="h-1 overflow-hidden rounded-full bg-white/10">
                        <div
                          className="h-full rounded-full bg-amber-400/90 transition-all duration-500"
                          style={{ width: `${Math.max(4, project.renderProgress)}%` }}
                        />
                      </div>
                    </div>
                  ) : null}
                  <div className="mt-5 flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void onOpen(project.id)}
                      className="btn-primary px-4 py-2 text-sm disabled:opacity-50"
                    >
                      {isBusy ? "Opening…" : "Open"}
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void onDuplicate(project.id)}
                      className="btn-secondary px-3 py-2 text-sm disabled:opacity-50"
                    >
                      Duplicate
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void onDelete(project.id, project.title)}
                      className="rounded-xl border border-rose-500/20 bg-rose-950/20 px-3 py-2 text-sm text-rose-200/90 transition hover:border-rose-400/35 disabled:opacity-50"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}