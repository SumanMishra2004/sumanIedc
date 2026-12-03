"use client";

import Link from "next/link";
import type { HomePageData } from "@/types/content";

// ─── Hardcoded hero values ─────────────────────────────────────────────────────
const HERO_HEADING_LINE1 = "Innovation &";
const HERO_HEADING_LINE2 = "Entrepreneurship";
const HERO_HEADING_LINE3 = "Development Cell";
const HERO_DEPARTMENT = "Computer Science and Engineering";
const HERO_SPECIALISATIONS = ["Internet of Things", "Cyber Security", "Blockchain Technology"];
const HERO_PRIMARY_CTA = "Explore Programs →";
const HERO_SECONDARY_CTA = "Meet the Team";

// ─── Fallback defaults ────────────────────────────────────────────────────────
const FALLBACK: HomePageData = {
  heroBackground: null,
  heroTagline: "Innovate · Build · Disrupt",
  heroMissionBlurb:
    "A premier research and innovation hub empowering students, faculty, and industry partners to co-create breakthrough technologies — from IoT and AI to quantum computing and space systems.",
  aboutEyebrow: "◆ Who We Are ◆",
  aboutHeading: "Crafting stories that resonate.",
  aboutBody: "",
  aboutCtaLabel: "Explore More",
};

interface HeroSectionProps {
  data?: HomePageData | null;
}

export default function HeroSection({ data }: HeroSectionProps) {
  const d = data ?? FALLBACK;

  const bgUrl = d.heroBackground;

  return (
    <div
      className="relative isolate flex w-full flex-1 overflow-x-clip bg-background bg-cover bg-center bg-no-repeat font-sans transition-colors duration-300 lg:bg-right"
      style={bgUrl ? { backgroundImage: `url('${bgUrl}')` } : undefined}
    >
      {bgUrl && (
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 bg-background/80 lg:bg-transparent lg:bg-linear-to-r lg:from-background lg:via-background/90 lg:to-background/10" />
      )}

      <div className="flex w-full items-stretch">
        <div className="flex w-full min-w-0 flex-col items-center justify-center gap-[clamp(0.75rem,1.7svh,1.125rem)] px-4 py-[clamp(1.5rem,4svh,3rem)] text-center sm:px-8 md:w-[min(84%,48rem)] md:items-start md:gap-[clamp(0.625rem,1.6svh,1.25rem)] md:px-[4.5vw] md:py-[clamp(1.25rem,3svh,2.75rem)] md:text-left lg:w-[min(66%,74rem)] lg:px-[4vw] 3xl:w-[min(62%,85rem)] 3xl:gap-[clamp(0.875rem,1.8svh,1.5rem)] 3xl:px-[clamp(4rem,4.5vw,8rem)]">
          <h1 className="max-w-full font-(family-name:--font-bebas-neue) text-[clamp(2rem,10.5vw,4rem)] leading-[0.92] font-normal tracking-[0.01em] text-foreground md:text-[clamp(3.25rem,min(7.4vw,12svh),4.75rem)] lg:text-[clamp(3.75rem,min(6.1vw,13svh),7.5rem)]">
            <span className="block">{HERO_HEADING_LINE1}</span>{" "}
            <span className="block">{HERO_HEADING_LINE2}</span>{" "}
            <span className="block text-primary">{HERO_HEADING_LINE3}</span>
          </h1>

          {/* Acronym + line */}
          <div className="flex w-full items-center justify-center gap-3.5 md:justify-start">
            <span className="font-mono text-sm sm:text-lg md:text-xl lg:text-2xl font-bold text-background bg-primary px-4 py-1 tracking-[0.22em] rounded">
              I.E.D.C
            </span>
            <div aria-hidden="true" className="hidden h-px max-w-40 flex-1 bg-gradient-to-r from-primary to-transparent md:block" />
          </div>

          {/* Department */}
          <h2 className="font-[family-name:var(--font-bebas-neue)] text-[clamp(1.125rem,min(3.4vw,4.8svh),2.25rem)] leading-none font-normal tracking-[0.015em] text-foreground/75">
            
            {HERO_DEPARTMENT}
          </h2>
      <div className="flex flex-wrap justify-center gap-2 md:justify-start">
            {HERO_SPECIALISATIONS.map((s) => (
              <span
                key={s}
                className="font-mono text-[9px] sm:text-[10px] tracking-[0.06em] uppercase text-primary border border-primary/35 bg-primary/5 px-3 py-1 rounded"
              >
                {s}
              </span>
            ))}
          </div>
          {/* Mission blurb */}
          {d.heroMissionBlurb && (
            <p className="max-w-[38ch] text-pretty font-[family-name:var(--font-syne)] text-sm leading-relaxed text-foreground/60 sm:text-base md:max-w-[55ch]">
              {d.heroMissionBlurb}
            </p>
          )}

          {/* Specialisations */}
          

          {/* CTA buttons */}
          <div className="flex w-full flex-wrap justify-center gap-2.5 md:justify-start md:gap-3">
            <Link href="/#programs" className="inline-flex min-h-11 min-w-36 items-center justify-center rounded bg-primary px-3.5 text-center text-[11px] font-bold tracking-[0.08em] text-primary-foreground uppercase transition-colors hover:bg-primary/85 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary sm:px-6">
              {HERO_PRIMARY_CTA}
            </Link>
            <Link href="/team" className="inline-flex min-h-11 min-w-36 items-center justify-center rounded border border-primary/45 px-3.5 text-center text-[11px] font-bold tracking-[0.08em] text-primary uppercase transition-colors hover:bg-primary/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary sm:px-6">
              {HERO_SECONDARY_CTA}
            </Link>
          </div>
        </div>

        <div aria-hidden="true" className="ml-auto hidden w-14 shrink-0 items-center justify-center border-l border-primary/20 py-4 lg:flex">
          <div className="[writing-mode:vertical-rl] [text-orientation:mixed] rotate-180 font-mono text-[11px] tracking-[0.35em] uppercase text-primary/80 select-none font-extrabold">
            {d.heroTagline}
          </div>
        </div>
      </div>
    </div>
  );
}
