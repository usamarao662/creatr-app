# Creatr deployment guide

This document describes how to deploy Creatr **without changing application logic**. It reflects the current repo: Next.js 15 App Router, Supabase (auth + DB + storage), OpenAI APIs, and server-side FFmpeg renders.

---

## 1. Required environment variables

### Required (production will not work without these)

| Variable | Exposure | Purpose |
|----------|----------|---------|
| `NEXT_PUBLIC_SUPABASE_URL` | Browser + server | Supabase project URL (root, e.g. `https://xxxx.supabase.co`, **not** `/rest/v1`) |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Browser + server | Supabase anon/public key for auth, RLS-protected DB, and storage |
| `OPENAI_API_KEY` | **Server only** | Whisper transcription, video analysis, director plan, edit timeline, agent workflow |

### Strongly recommended

| Variable | Default if unset | Purpose |
|----------|------------------|---------|
| `NEXT_PUBLIC_VIDEO_UPLOAD_MAX_BYTES` | `52428800` (50 MB) | Client-side upload cap; **must match** Supabase Storage max file size for the `videos` bucket |

### Optional (FFmpeg / OpenAI / feature flags)

| Variable | Purpose |
|----------|---------|
| `FFMPEG_BIN` | Absolute path to `ffmpeg` if `ffmpeg-static` is unavailable on the host OS/arch |
| `FFPROBE_BIN` | Absolute path to `ffprobe` if `ffprobe-static` is unavailable |
| `OPENAI_VIDEO_ANALYSIS_MODEL` | Default: `gpt-4o-mini` (`/api/analyze-video`) |
| `OPENAI_DIRECTOR_MODEL` | Default: `gpt-4o-mini` (`/api/director-plan`) |
| `OPENAI_EDIT_TIMELINE_MODEL` | Default: `gpt-4o-mini` (`/api/edit-timeline`) |
| `CREATR_RENDER_DECISION_ENGINE` | `1` enables optional cinematic render metadata (off by default) |
| `CREATR_RENDER_ADVANCED_CAPTIONS` | Requires decision engine |
| `CREATR_RENDER_RETENTION_FADE_BIAS` | Snappier crossfades heuristic |
| `CREATR_RETENTION_INTELLIGENCE` | Rhythm/hook layer |
| `CREATR_VIRAL_PSYCHOLOGY_LAYER` | Psychology-informed caption/zoom hints |
| `CREATR_DEAD_TIME_V1` | Transcript dead-time trim |
| `CREATR_QUALITY_SCORING` | Post-export heuristic scores |
| `CREATR_POST_RENDER_QA` | Post-export QA pass |

**Not used by this codebase today:** `SUPABASE_SERVICE_ROLE_KEY` (all server routes use the anon key + user session cookies). Do not expose a service role key to the browser.

Template: [`.env.production.example`](./.env.production.example)

---

## 2. Supabase migrations (apply in order)

Run on the **production** Supabase project before first deploy (SQL Editor or `supabase db push`):

| Order | File | What it does |
|-------|------|----------------|
| 1 | `supabase/migrations/20260513120000_create_videos_bucket.sql` | `videos` bucket + RLS (`{user_id}/…` paths) |
| 2 | `supabase/migrations/20260513200000_rendered_videos_bucket.sql` | `rendered-videos` bucket + RLS |
| 3 | `supabase/migrations/20260514120000_videos_storage_rls_fix.sql` | Storage policy fixes |
| 4 | `supabase/migrations/20260515140000_create_waitlist.sql` | `waitlist` table + RLS |
| 5 | `supabase/migrations/20260516120000_create_projects.sql` | `projects` table + RLS |
| 6 | `supabase/migrations/20260516130000_project_render_queue.sql` | Render status columns on `projects` |

**Verify after migrate**

- Tables: `waitlist`, `projects` (with `render_status`, `render_progress`, etc.)
- Storage buckets: `videos`, `rendered-videos` (both **private**)
- RLS enabled on all user tables

---

## 3. OpenAI API key setup

1. Create a key at [platform.openai.com/api-keys](https://platform.openai.com/api-keys).
2. Enable **billing** on the OpenAI organization (Whisper and chat/completions are metered).
3. Set `OPENAI_API_KEY` in your host’s environment (never `NEXT_PUBLIC_*`).
4. **Whisper limit:** API accepts ~25 MB per audio file. Creatr extracts mono 16 kHz MP3 server-side via FFmpeg before calling Whisper, so larger **video** uploads can still be transcribed if compressed audio is under the limit.
5. Optional: set usage limits/alerts in the OpenAI dashboard.

**Routes that call OpenAI**

- `POST /api/transcribe` — Whisper  
- `POST /api/analyze-video` — vision + JSON  
- `POST /api/director-plan` — chat  
- `POST /api/edit-timeline` — chat  
- `POST /api/agent/video-workflow` — orchestrates the above + render  

---

## 4. FFmpeg / ffprobe hosting requirements

Creatr depends on **Node.js** (not Edge) for media routes:

- npm packages: `ffmpeg-static`, `ffprobe-static`
- `next.config.ts` marks `ffmpeg-static` as `serverExternalPackages`
- Binaries resolve from env override or bundled static paths (`FFMPEG_BIN`, `FFPROBE_BIN`)

**Runtime needs**

- **OS:** Linux x64/arm64 typical for cloud (bundled binaries target common Linux builds)
- **Disk:** writable `/tmp` for downloads, normalize, and encode (can be hundreds of MB per job)
- **CPU:** multi-minute FFmpeg work is CPU-bound
- **Memory:** probe + encode spikes; under-provisioned serverless may OOM on long clips

**Routes that invoke FFmpeg/ffprobe**

| Route | `maxDuration` (seconds) |
|-------|-------------------------|
| `/api/render/timeline` | 900 |
| `/api/agent/video-workflow` | 900 |
| `/api/video/convert-for-render` | 600 |
| `/api/transcribe` | 300 |
| `/api/analyze-video` | 300 |
| `/api/director-plan` | 120 |
| `/api/edit-timeline` | 120 |

If bundled binaries fail (wrong arch, read-only filesystem), set `FFMPEG_BIN` and `FFPROBE_BIN` to system-installed tools in a **Docker** image.

---

## 5. Vercel limitations for long video renders

Creatr sets `export const maxDuration = 900` (15 minutes) on render and agent routes. **Standard Vercel limits are far lower:**

| Plan | Typical serverless max duration |
|------|----------------------------------|
| Hobby | **10 s** — renders will fail |
| Pro | Up to **300 s** (5 min) configurable per route |
| Enterprise | Up to **900 s** (15 min) |

Additional Vercel constraints for FFmpeg workloads:

- **Payload/body size** limits on serverless invocations  
- **`/tmp` storage** (~512 MB on Pro) — large sources + intermediates can fill disk  
- **Memory** ceiling per function (configure in project settings)  
- **No persistent local disk** between invocations  
- Cold starts reload large native binaries  

**Practical guidance**

- Do **not** expect reliable 10–15 minute Safe Render exports on Vercel Hobby.  
- On Vercel Pro, treat **~5 minutes** as a hard ceiling unless you have Enterprise.  
- Detached background render (`detach: true` + `after()`) still runs in the **same** serverless invocation budget on Vercel—it does not bypass timeout.  

---

## 6. Recommended hosting for render jobs

### Option A — Single platform (simplest, non-Vercel or Vercel Enterprise)

Deploy the full Next.js app where long Node processes are allowed:

| Platform | Notes |
|----------|--------|
| **Railway** / **Render** / **Fly.io** | Docker or Node service; set start command `npm start`; increase timeout/memory |
| **AWS ECS / GCP Cloud Run** | Container with `ffmpeg` in image; best control for CPU/memory |
| **Dedicated VPS** | Node + system `ffmpeg`; predictable `/tmp` and no serverless cap |

Use a Dockerfile that installs Node 20+, copies the app, runs `npm run build`, and optionally system `ffmpeg` as fallback.

### Option B — Split web + worker (recommended at scale)

| Component | Host | Role |
|-----------|------|------|
| Web UI + short APIs | Vercel / Netlify | Auth, upload UI, OpenAI steps under timeout |
| Render worker | Railway / Fly / ECS | Consumes jobs from DB queue (`projects.render_*`), runs FFmpeg, uploads to `rendered-videos` |

The repo already persists render status on `projects` for polling; a future worker would call the same storage paths without changing the creative pipeline modules.

### Option C — Vercel for UI only (current code, limited renders)

Accept that **only short clips** complete on Vercel Pro; document the limit for users.

---

## 7. Production redirect URLs (Supabase Auth)

OAuth and email links use the app route **`/auth/callback`** (`app/auth/callback/route.ts`). The client builds:

`{origin}/auth/callback?next=/dashboard`

### Supabase Dashboard → Authentication → URL Configuration

| Setting | Example |
|---------|---------|
| **Site URL** | `https://your-production-domain.com` |
| **Redirect URLs** | `https://your-production-domain.com/auth/callback` |

Also add **preview/staging** URLs if you use branch deploys, e.g.:

- `https://creatr-staging.vercel.app/auth/callback`

Keep local dev entries if the same project is shared:

- `http://127.0.0.1:3000/auth/callback`
- `http://localhost:3000/auth/callback`

### Google Cloud Console (if using Google OAuth)

Authorized redirect URI must match Supabase’s Google provider callback (shown in Supabase → Authentication → Providers → Google), **not** only your app URL.

---

## 8. Storage bucket checklist

| Bucket ID | Public? | Path pattern | Used for |
|-----------|---------|--------------|----------|
| `videos` | **No** | `{auth.uid()}/…` | User uploads (proxies, originals) |
| `rendered-videos` | **No** | `{auth.uid()}/…` | FFmpeg exports |

**Dashboard checks**

- [ ] Both buckets exist with IDs exactly `videos` and `rendered-videos`  
- [ ] Buckets are **private** (signed URLs in app)  
- [ ] Max upload size ≥ `NEXT_PUBLIC_VIDEO_UPLOAD_MAX_BYTES`  
- [ ] MIME types allowed include `video/*` (and `audio/*` if needed)  
- [ ] RLS policies from migrations applied (users only access their folder)  

**App constants:** `src/lib/storage/constants.ts`

---

## 9. Build and start commands

From `package.json`:

```bash
# Install
npm ci

# Typecheck (CI)
npx tsc --noEmit

# Production build
npm run build

# Run production server (Node)
npm start
```

| Command | When |
|---------|------|
| `npm run build` | Deploy step; outputs `.next` |
| `npm start` | Runs `next start` (default port **3000**) |
| `npm run dev` | Local development only |

**Vercel:** framework preset Next.js; build `npm run build`; output handled by Next; no custom start (serverless).  

**Docker / VM:** run `npm run build` then `npm start` behind a reverse proxy (HTTPS).

**Node version:** use **Node 20 LTS** or newer (matches `@types/node` ^20).

---

## 10. Deployment risks

| Risk | Impact | Mitigation |
|------|--------|------------|
| Serverless timeout | Render/agent jobs killed mid-encode | Host with ≥5–15 min timeout or split worker |
| `/tmp` exhaustion | FFmpeg fails on large files | Shorter clips; larger disk; non-serverless host |
| Memory OOM | Crash during normalize/encode | Increase memory; cap upload duration/size |
| Missing migrations | 500s on projects/waitlist/storage | Run all migrations in §2 |
| `OPENAI_API_KEY` missing | Transcribe/AI steps fail at runtime | CI check env; smoke test `/api/transcribe` |
| OpenAI cost spikes | Bill shock | Usage limits; cache analysis where possible |
| Anon key only | Cannot bypass RLS (by design) | Never ship service role to client |
| Whisper 25 MB audio cap | Transcribe fails after FFmpeg | Shorter clips; user messaging on Processing page |
| Upload size mismatch | Confusing upload errors | Align Supabase bucket limit with `NEXT_PUBLIC_VIDEO_UPLOAD_MAX_BYTES` |
| Google OAuth redirect mismatch | Login fails | Exact production `/auth/callback` in Supabase + Google |
| `maxDuration` 900 on Vercel non-Enterprise | Config ignored or deploy warning | Lower plan limits; use Option B hosting |
| Detached render on Vercel | Still subject to function timeout | Do not assume background render survives navigation on serverless |
| ffmpeg-static arch | ENOENT on exotic platform | Docker + `FFMPEG_BIN` / `FFPROBE_BIN` |
| Cold start + large binary | Slow first render | Keep-alive, minimum instances, or dedicated worker |

---

## Quick verify after deploy

```bash
curl -s "https://YOUR_DOMAIN/api/health/supabase" | jq .
```

Expected: `"ok": true` when env vars and Supabase project are correct.

See also: [PRODUCTION_CHECKLIST.md](./PRODUCTION_CHECKLIST.md)
