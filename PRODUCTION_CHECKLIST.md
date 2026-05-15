# Creatr production checklist

Use this before and immediately after go-live. Pair with [DEPLOYMENT.md](./DEPLOYMENT.md) for context.

## Pre-deploy

- [ ] Supabase project created (production, not dev keys in prod)
- [ ] All migrations applied in order (see DEPLOYMENT.md §2)
- [ ] Storage buckets `videos` and `rendered-videos` exist (private)
- [ ] Storage max upload size set and `NEXT_PUBLIC_VIDEO_UPLOAD_MAX_BYTES` matches (bytes)
- [ ] Auth providers configured (Google OAuth client + Supabase provider)
- [ ] Supabase **Site URL** = production origin (e.g. `https://app.creatr.example`)
- [ ] Supabase **Redirect URLs** include `https://<production-domain>/auth/callback`
- [ ] `OPENAI_API_KEY` set in host secrets; billing enabled on OpenAI account
- [ ] Hosting plan supports long-running Node routes (see DEPLOYMENT.md §5–6) **or** render worker split planned
- [ ] `npm run build` passes locally
- [ ] `npx tsc --noEmit` passes locally

## Environment variables (host dashboard)

- [ ] `NEXT_PUBLIC_SUPABASE_URL`
- [ ] `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- [ ] `OPENAI_API_KEY`
- [ ] `NEXT_PUBLIC_VIDEO_UPLOAD_MAX_BYTES` (if not using 50 MB default)

## Post-deploy smoke tests

- [ ] `GET /api/health/supabase` → `ok: true`
- [ ] Sign up / log in (email or Google) → lands on `/dashboard`
- [ ] OAuth callback: no `redirect_uri_mismatch` or missing-code errors
- [ ] Upload a short clip → appears in Storage under `{userId}/`
- [ ] Run transcribe on Processing (short clip, under 25 MB audio after FFmpeg)
- [ ] Safe render on Preview (short clip) → export in `rendered-videos` bucket
- [ ] Dashboard project card loads; open project restores brief
- [ ] Background render banner updates if `detach` export used (requires migration `20260516130000`)

## Security

- [ ] `.env.local` / production secrets **not** in git
- [ ] Only **anon** key in `NEXT_PUBLIC_*` (no service role in browser)
- [ ] RLS enabled on `projects`, `waitlist`, and storage policies verified

## Monitoring & limits

- [ ] Function timeout and memory alerts configured on host
- [ ] OpenAI usage/budget alerts enabled
- [ ] Supabase storage quota and egress reviewed
- [ ] Error logging (Vercel logs / external APM) can capture `[creatr-render]` and `[agent-render]` lines

## Known risks accepted

- [ ] Team understands Vercel Hobby **cannot** run 15-minute renders (see DEPLOYMENT.md)
- [ ] Team understands `/tmp` and memory limits for FFmpeg on serverless
- [ ] Waitlist table is public-insert via anon RLS — acceptable for landing page

## Rollback

- [ ] Previous deployment ID / image tagged in host
- [ ] DB migrations are forward-only; document manual rollback if a migration must be reverted
