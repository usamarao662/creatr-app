import Link from "next/link";

import { WaitlistSection } from "@/components/marketing/WaitlistSection";

const features = [
  {
    title: "Cinematic style engine",
    text: "Turn rough footage into polished edits with premium mood presets inspired by film, fashion, and lifestyle creators.",
  },
  {
    title: "AI rhythm matching",
    text: "Creatr finds cut points by reading beat, speech cadence, and visual momentum frame-by-frame.",
  },
  {
    title: "Auto narrative assembly",
    text: "From hooks to payoffs, your clips are structured into scroll-stopping story arcs in minutes.",
  },
];

const steps = [
  { label: "01", title: "Shoot", text: "Capture raw clips on your phone or camera." },
  { label: "02", title: "Describe", text: "Type the vibe: moody, punchy, nostalgic, or bold." },
  { label: "03", title: "Publish", text: "Receive platform-ready cuts for TikTok, Reels, and Shorts." },
];

const faqs = [
  {
    q: "Can I customize the edit after AI renders it?",
    a: "Yes. You can tweak pacing, text overlays, and music cues before exporting the final version.",
  },
  {
    q: "Does Creatr support brand templates?",
    a: "Absolutely. Save typography, color treatment, transitions, and audio preferences per brand.",
  },
  {
    q: "Is this built for solo creators or teams?",
    a: "Both. Solo creators move faster, and teams get shared workspaces with simple review workflows.",
  },
];

export default function HomePage() {
  return (
    <main className="page-shell relative overflow-x-hidden text-zinc-50">
      <div className="pointer-events-none absolute inset-0">
        <div className="grid-overlay absolute inset-0 opacity-30" aria-hidden />
        <div className="aurora absolute -left-28 top-12 h-80 w-80 rounded-full bg-violet-500/18 blur-3xl" />
        <div className="aurora delay-200 absolute right-[-4rem] top-1/3 h-96 w-96 rounded-full bg-cyan-500/12 blur-3xl" />
      </div>

      <section className="creatr-marketing relative flex min-h-[85vh] flex-col items-center justify-center py-20 text-center md:py-28">
        <p className="reveal glass rounded-full border border-white/10 px-4 py-1.5 text-[11px] font-semibold uppercase tracking-[0.28em] text-zinc-300">
          Creatr AI studio
        </p>
        <h1 className="reveal mt-8 max-w-4xl text-balance text-4xl font-semibold tracking-tight text-white md:text-6xl md:leading-[1.05]">
          Shoot content. Describe the vibe. AI edits the rest.
        </h1>
        <p className="reveal soft-text mt-6 max-w-2xl text-pretty text-base leading-relaxed md:text-xl">
          Creatr is your AI director for short-form content — cinematic, fast, and obsessively polished.
        </p>
        <div className="reveal mt-12 flex flex-wrap items-center justify-center gap-3">
          <Link href="/dashboard" className="btn-primary px-8 py-3.5 text-sm md:text-[0.9375rem]">
            Start creating
          </Link>
          <Link href="/upload" className="btn-secondary px-8 py-3.5 text-sm font-semibold md:text-[0.9375rem]">
            Open upload workspace
          </Link>
        </div>
      </section>

      <section className="creatr-marketing relative py-20 md:py-28">
        <h2 className="text-3xl font-semibold tracking-tight text-white md:text-4xl">Features</h2>
        <p className="soft-text mt-2 max-w-xl text-sm md:text-base">Everything you need to go from raw to remarkable.</p>
        <div className="mt-10 grid gap-4 md:grid-cols-3">
          {features.map((item) => (
            <article key={item.title} className="reveal glass panel-hover rounded-2xl border border-white/[0.06] p-6 md:p-7">
              <h3 className="text-lg font-semibold tracking-tight text-zinc-50">{item.title}</h3>
              <p className="soft-text mt-3 text-sm leading-relaxed">{item.text}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="creatr-marketing relative py-20 md:py-28">
        <h2 className="text-3xl font-semibold tracking-tight text-white md:text-4xl">How it works</h2>
        <div className="mt-10 grid gap-4 md:grid-cols-3">
          {steps.map((step) => (
            <article key={step.label} className="reveal glass panel-hover rounded-2xl border border-white/[0.06] p-6 md:p-7">
              <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-zinc-500">{step.label}</p>
              <h3 className="mt-3 text-lg font-semibold text-zinc-50">{step.title}</h3>
              <p className="soft-text mt-2 text-sm leading-relaxed">{step.text}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="creatr-marketing relative py-20 md:py-28">
        <div className="reveal glass rounded-[1.75rem] border border-white/[0.08] bg-gradient-to-br from-white/[0.08] to-transparent p-8 md:p-12">
          <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-zinc-500">Showcase</p>
          <h2 className="mt-4 max-w-3xl text-3xl font-semibold tracking-tight text-white md:text-4xl">
            From raw takes to platform-ready cuts in one pass.
          </h2>
          <p className="soft-text mt-4 max-w-3xl text-sm leading-relaxed md:text-base">
            Creatr automatically detects highlights, balances pacing, color-matches scenes, and applies adaptive captions.
          </p>
        </div>
      </section>

      <section className="creatr-marketing relative py-20 md:py-28">
        <h2 className="text-3xl font-semibold tracking-tight text-white md:text-4xl">Pricing</h2>
        <div className="mt-10 grid gap-4 md:grid-cols-3">
          <article className="reveal glass panel-hover rounded-2xl border border-white/[0.06] p-6 md:p-7">
            <h3 className="text-lg font-semibold text-zinc-50">Starter</h3>
            <p className="mt-3 text-3xl font-semibold tracking-tight text-white">$19</p>
            <p className="soft-text mt-2 text-sm leading-relaxed">Perfect for solo creators launching consistently.</p>
          </article>
          <article className="reveal glass panel-hover rounded-2xl border border-violet-500/25 bg-gradient-to-b from-violet-500/15 to-transparent p-6 md:p-7 ring-1 ring-inset ring-violet-400/20">
            <h3 className="text-lg font-semibold text-zinc-50">Pro</h3>
            <p className="mt-3 text-3xl font-semibold tracking-tight text-white">$49</p>
            <p className="soft-text mt-2 text-sm leading-relaxed">Advanced style controls and faster render queue.</p>
          </article>
          <article className="reveal glass panel-hover rounded-2xl border border-white/[0.06] p-6 md:p-7">
            <h3 className="text-lg font-semibold text-zinc-50">Studio</h3>
            <p className="mt-3 text-3xl font-semibold tracking-tight text-white">$99</p>
            <p className="soft-text mt-2 text-sm leading-relaxed">Shared team workspace and branded export presets.</p>
          </article>
        </div>
      </section>

      <WaitlistSection />

      <section className="creatr-marketing relative py-20 md:py-28">
        <h2 className="text-3xl font-semibold tracking-tight text-white md:text-4xl">FAQ</h2>
        <div className="mt-10 space-y-4">
          {faqs.map((item) => (
            <article key={item.q} className="reveal glass panel-hover rounded-2xl border border-white/[0.06] p-6 md:p-7">
              <h3 className="text-lg font-semibold text-zinc-50">{item.q}</h3>
              <p className="soft-text mt-2 text-sm leading-relaxed">{item.a}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="creatr-marketing relative pb-24 pt-8 text-center md:pb-32">
        <div className="reveal glass rounded-[1.75rem] border border-white/[0.08] bg-gradient-to-b from-white/[0.07] to-transparent p-10 md:p-14">
          <h2 className="text-balance text-3xl font-semibold tracking-tight text-white md:text-5xl">
            Ready to direct your content with AI?
          </h2>
          <Link href="/dashboard" className="btn-primary mt-10 inline-flex px-10 py-3.5 text-sm md:text-base">
            Start creating
          </Link>
        </div>
      </section>
    </main>
  );
}
