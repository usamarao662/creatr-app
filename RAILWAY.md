# Deploy Creatr on Railway

Step-by-step guide to run the full Creatr Next.js app on [Railway](https://railway.com) with Supabase and OpenAI. No application code changes are required.

For general deployment context (migrations, risks, Vercel comparison), see [DEPLOYMENT.md](./DEPLOYMENT.md).

---

## Prerequisites

- GitHub repo containing this project
- [Supabase](https://supabase.com) **production** project with migrations applied (see [Storage & database](#storage--database))
- [OpenAI](https://platform.openai.com) API key with billing enabled
- Railway account

---

## 1. Connect the GitHub repo

1. Log in to [Railway](https://railway.com) → **New Project**.
2. Choose **Deploy from GitHub repo**.
3. Authorize Railway if prompted, then select the **Creatr** repository.
4. Railway creates a **Service** and starts a first build (Nixpacks auto-detects Next.js).

**Optional:** restrict deploys to `main` only — Service → **Settings** → **Source** → set production branch.

**Monorepo:** if Creatr lives in a subfolder, set **Root Directory** to that path in Service → **Settings** → **Source**.

---

## 2. Node version

Creatr targets **Node 20 LTS** (matches `@types/node` ^20 in this repo).

In Railway → Service → **Settings** → **Environment** (or **Variables**):

| Variable | Value |
|----------|--------|
| `NODE_VERSION` | `20` |

Or add a variable `NIXPACKS_NODE_VERSION=20` if the build image ignores `NODE_VERSION`.

Confirm in deploy logs: `node -v` should report v20.x.

---

## 3. Build and start commands

Configure in **Service → Settings → Deploy** (or the **Build** / **Deploy** section):

| Setting | Value |
|---------|--------|
| **Build command** | `npm ci && npm run build` |
| **Start command** | `npm start` |

`npm start` runs `next start`, which listens on Railway’s `PORT` (injected automatically). Do not hard-code port `3000` in Railway networking.

**First-time alternative:** `npm install && npm run build` if `package-lock.json` is missing (this repo includes a lockfile — prefer `npm ci`).

**Health check (optional):** HTTP path `/api/health/supabase` — expects JSON with `"ok": true` when env is correct.

---

## 4. Required environment variables

Set in **Service → Variables** (production). Use [`.env.production.example`](./.env.production.example) as a template.

### Required

| Variable | Where to get it | Notes |
|----------|-----------------|--------|
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase → **Project Settings** → **API** → Project URL | Root URL only, e.g. `https://abcdefgh.supabase.co` — **not** `/rest/v1` |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase → **API** → `anon` `public` key | Safe for browser; RLS enforces access |
| `OPENAI_API_KEY` | [OpenAI API keys](https://platform.openai.com/api-keys) | **Server only** — never prefix with `NEXT_PUBLIC_` |

### Strongly recommended

| Variable | Example | Notes |
|----------|---------|--------|
| `NEXT_PUBLIC_VIDEO_UPLOAD_MAX_BYTES` | `52428800` | Must match Supabase **videos** bucket max upload size (bytes). Default in app: 50 MB |

### Optional (only if needed)

| Variable | When |
|----------|------|
| `FFMPEG_BIN` | Bundled `ffmpeg-static` fails at runtime |
| `FFPROBE_BIN` | Bundled `ffprobe-static` fails at runtime |
| `OPENAI_VIDEO_ANALYSIS_MODEL` | Override default `gpt-4o-mini` |
| `OPENAI_DIRECTOR_MODEL` | Override default `gpt-4o-mini` |
| `OPENAI_EDIT_TIMELINE_MODEL` | Override default `gpt-4o-mini` |
| `CREATR_*` flags | Experimental render features (see DEPLOYMENT.md) |

Railway does **not** need `VERCEL_URL`. Auth redirects use the browser origin (`window.location.origin`), so your Railway public URL must be allowed in Supabase (below).

---

## 5. Supabase production URLs

Use a **dedicated production** Supabase project (not local/dev keys).

### API values (Railway variables)

```
NEXT_PUBLIC_SUPABASE_URL=https://<project-ref>.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=<anon-key>
```

### Auth URL configuration

After Railway assigns a public domain (e.g. `https://creatr-production.up.railway.app`) or you attach a custom domain:

**Supabase → Authentication → URL Configuration**

| Field | Value |
|-------|--------|
| **Site URL** | `https://<your-railway-domain>` |
| **Redirect URLs** | `https://<your-railway-domain>/auth/callback` |

Add **each** domain you use (production + staging):

```
https://creatr-production.up.railway.app/auth/callback
https://app.yourdomain.com/auth/callback
```

Keep local dev URLs if the same Supabase project is shared:

```
http://127.0.0.1:3000/auth/callback
http://localhost:3000/auth/callback
```

**Google OAuth:** in Google Cloud Console, use the redirect URI shown in Supabase → **Authentication** → **Providers** → **Google** (Supabase’s callback), and ensure the provider is enabled in Supabase.

---

## 6. OpenAI key

1. Create a secret key at [platform.openai.com/api-keys](https://platform.openai.com/api-keys).
2. Enable **billing** on the organization.
3. In Railway → **Variables**, add `OPENAI_API_KEY=sk-...` (no quotes in dashboard).
4. Set usage limits/alerts in OpenAI if desired.

**Used by:** transcribe (Whisper), analyze-video, director-plan, edit-timeline, video agent.

**Whisper:** ~25 MB max per audio request; Creatr compresses audio with FFmpeg first, so short–medium videos usually work.

---

## 7. FFmpeg / ffprobe on Railway

Creatr runs media work on the **Node.js** runtime (`runtime = "nodejs"` on API routes), not Edge.

| Component | Source |
|-----------|--------|
| `ffmpeg` | npm `ffmpeg-static` (also listed in `next.config.ts` `serverExternalPackages`) |
| `ffprobe` | npm `ffprobe-static` |

On Railway’s default **Linux** Nixpacks image, bundled binaries usually work **without** setting `FFMPEG_BIN` / `FFPROBE_BIN`.

**If renders fail with “FFmpeg not found” or ENOENT:**

1. Check deploy logs for architecture errors.
2. Set variables to system binaries (requires installing ffmpeg in a custom Dockerfile or `nixpacks.toml` — only if you add infra later).
3. Or set `FFMPEG_BIN` / `FFPROBE_BIN` after installing `ffmpeg` in the image.

**Resource sizing (recommended for Safe Render):**

- **Memory:** ≥ 2 GB (4 GB safer for longer clips)
- **CPU:** shared vCPU is fine for MVP; dedicated CPU speeds encodes
- **Disk:** FFmpeg uses `/tmp`; long jobs may need hundreds of MB free

Railway runs a **long-lived container**, so multi-minute renders (routes allow up to **900s** in code) are viable unlike typical Vercel Hobby limits. Scale the service if renders timeout or OOM.

---

## 8. Storage & database

Apply all Supabase migrations **before** go-live (SQL Editor or `supabase db push`), in order:

1. `20260513120000_create_videos_bucket.sql`
2. `20260513200000_rendered_videos_bucket.sql`
3. `20260514120000_videos_storage_rls_fix.sql`
4. `20260515140000_create_waitlist.sql`
5. `20260516120000_create_projects.sql`
6. `20260516130000_project_render_queue.sql`

### Storage bucket checklist

| Bucket ID | Public? | Path pattern | Purpose |
|-----------|---------|--------------|---------|
| `videos` | **No** | `{user_id}/…` | User uploads |
| `rendered-videos` | **No** | `{user_id}/…` | FFmpeg exports |

**Verify in Supabase → Storage**

- [ ] Bucket IDs are exactly `videos` and `rendered-videos`
- [ ] Both buckets are **private**
- [ ] Max upload size ≥ `NEXT_PUBLIC_VIDEO_UPLOAD_MAX_BYTES` (default 50 MB = `52428800`)
- [ ] RLS policies from migrations are active (users only access their own folder)

---

## 9. Generate a public URL

1. Railway Service → **Settings** → **Networking** → **Generate Domain**.
2. Copy the `*.up.railway.app` URL (or add a **Custom Domain**).
3. Update Supabase **Site URL** and **Redirect URLs** with that host (§5).
4. Redeploy if you changed variables that affect `NEXT_PUBLIC_*` (they are baked in at **build** time).

> **Important:** `NEXT_PUBLIC_*` variables are embedded during `npm run build`. After changing them in Railway, trigger a **new deploy** (rebuild).

---

## 10. Post-deploy test flow

Run on the Railway public URL with a **short test clip** (e.g. 10–30 s, under 50 MB).

### 0. API smoke test

```bash
curl -s "https://<your-railway-domain>/api/health/supabase"
```

Expect: `"ok": true` and HTTP 200.

---

### 1. Login

1. Open `https://<your-railway-domain>/login`.
2. Sign in with **Google** or **email** (if enabled in Supabase).
3. Confirm redirect to `/dashboard` without `redirect_uri_mismatch` or “Missing authorization code”.
4. If OAuth fails, re-check Supabase redirect URLs (§5).

---

### 2. Upload

1. Go to **Upload** (`/upload`).
2. **Create project** or **Start new project** if prompted.
3. Upload a small MP4 (within upload size limit).
4. Confirm the clip appears in the workspace grid.
5. In Supabase → **Storage** → `videos`, confirm an object under `{your-user-uuid}/`.

---

### 3. Prompt

1. Open **Prompt** (`/prompt`).
2. Set platform, style, mood, length, and editing direction.
3. Save / continue to lock the **project brief**.
4. Confirm navigation to **Processing** or **Preview** without errors.

---

### 4. Safe Render

1. Open **Preview** (`/preview`).
2. Ensure render mode is **Safe** (default).
3. Start export / **Render** (wording on the Preview page).
4. Wait for progress (SSE on page, or background banner if project id + detach).
5. Confirm success toast or “Export ready” on dashboard.
6. In Supabase → **Storage** → `rendered-videos`, confirm a new `.mp4` under your user folder.
7. Optional: on **Dashboard**, project card shows updated status / progress during render.

**If render fails:** check Railway **Deploy Logs** for `[creatr-render]` lines, memory/OOM, or FFmpeg errors.

---

### 5. Download

1. On **Preview**, open the completed export section.
2. Play the preview player if shown.
3. Use **Download** (or equivalent) to save the MP4 locally.
4. Confirm the file plays in a desktop player.

---

## Troubleshooting

| Symptom | Likely cause | Fix |
|---------|----------------|-----|
| `ok: false` on health check | Missing/wrong Supabase env | Set URL + anon key; **rebuild** |
| OAuth redirect error | Redirect URL not in Supabase | Add `https://<domain>/auth/callback` |
| Upload “too large” | Bucket limit below env cap | Raise Supabase limit or lower `NEXT_PUBLIC_VIDEO_UPLOAD_MAX_BYTES` |
| Transcribe fails | Missing/invalid `OPENAI_API_KEY` | Set key; enable billing |
| Render timeout | Service too small | Increase memory/CPU; use shorter clip |
| FFmpeg not found | Binary/arch issue | Try `FFMPEG_BIN` / `FFPROBE_BIN` or custom image |
| Stale config after env change | `NEXT_PUBLIC_*` at build time | Redeploy after variable changes |

---

## Related docs

- [DEPLOYMENT.md](./DEPLOYMENT.md) — full platform-agnostic deployment reference  
- [PRODUCTION_CHECKLIST.md](./PRODUCTION_CHECKLIST.md) — go-live checklist  
- [.env.production.example](./.env.production.example) — variable template  
