# Creatr Starter

A clean Next.js starter app for **Creatr** with:

- Tailwind CSS setup
- dark cinematic UI baseline
- authentication pages (`/login`, `/signup`)
- dashboard page (`/dashboard`)
- upload workspace page (`/upload`)

## Getting Started

1. Install dependencies:

```bash
npm install
```

2. Run development server:

```bash
npm run dev
```

3. Open [http://localhost:3000](http://localhost:3000)

## Project Structure

- `src/app/page.tsx` - landing
- `src/app/(auth)/login/page.tsx` - sign in page
- `src/app/(auth)/signup/page.tsx` - sign up page
- `src/app/dashboard/page.tsx` - dashboard
- `src/app/upload/page.tsx` - upload workspace
- `src/components/ui/` - reusable UI shells

## Notes

This starter uses static UI components only. Connect auth, API routes, and upload backends based on your stack preferences.
