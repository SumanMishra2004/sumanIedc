"use client";

import { useEffect, useRef } from "react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import type { HomePageData } from "@/types/content";

gsap.registerPlugin(ScrollTrigger);

const stats = [
  {
    value: "500",
    suffix: "+",
    label: "Research Papers",
    sub: "Top-tier journals & conferences",
  },
  {
    value: "50",
    suffix: "+",
    label: "Patents Filed",
    sub: "IP protected innovations",
  },
  {
    value: "10",
    suffix: "M+",
    prefix: "$",
    label: "Research Grants",
    sub: "Govt & private funding",
  },
  {
    value: "100",
    suffix: "+",
    label: "Global Partners",
    sub: "Universities & tech giants",
  },
  {
    value: "25",
    suffix: "+",
    label: "Years Active",
    sub: "Pioneering since 1999",
  },
  {
    value: "300",
    suffix: "+",
    label: "PhD Graduates",
    sub: "Alumni shaping the world",
  },
];

/* ── Animated counter ─────────────────────────────────────────── */
function Counter({ target, duration = 2 }: { target: number; duration?: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const started = useRef(false);

  useEffect(() => {
    if (!ref.current) return;
    ScrollTrigger.create({
      trigger: ref.current,
      start: "top 90%",
      onEnter: () => {
        if (started.current) return;
        started.current = true;
        const obj = { val: 0 };
        gsap.to(obj, {
          val: target,
          duration,
          ease: "power2.out",
          onUpdate: () => {
            if (ref.current)
              ref.current.textContent = Math.round(obj.val).toString();
          },
        });
      },
    });
  }, [target, duration]);

  return <span ref={ref}>0</span>;
}

/* ── Main ─────────────────────────────────────────────────────── */
export default function StatsStrip({ data }: { data?: HomePageData["stats"] }) {
  const rowRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const ctx = gsap.context(() => {
      if (!rowRef.current) return;
      const cards = rowRef.current.querySelectorAll(".stat-card");

      // Set initial state via GSAP so Tailwind doesn't conflict
      gsap.set(cards, { opacity: 0, y: 40, rotateX: -10 });

      gsap.to(cards, {
        opacity: 1,
        y: 0,
        rotateX: 0,
        stagger: 0.09,
        duration: 0.85,
        ease: "power3.out",
        scrollTrigger: {
          trigger: rowRef.current,
          start: "top 100%", // fires as soon as any part enters viewport
          once: true,
        },
      });
    }, rowRef);
    return () => ctx.revert();
  }, []);

  const statsList = (data && data.length > 0) ? data : stats;

  return (
    <div
      ref={rowRef}
      className="grid w-full shrink-0 grid-cols-2 gap-px overflow-x-clip border-y border-border/40 bg-border/20 [perspective:1000px] md:grid-cols-3 lg:grid-cols-6"
    >
      {statsList.map((s, i) => (
        <div
          key={i}
          className="stat-card group relative min-w-0 overflow-hidden bg-background px-[clamp(0.625rem,1.6vw,2rem)] py-[clamp(0.875rem,1.8svh,1.25rem)] text-center text-foreground transition-colors duration-300 hover:bg-muted/30 md:py-[clamp(1rem,2.6svh,2rem)] md:text-left dark:bg-card dark:hover:bg-muted/10"
        >
          {/* left accent bar */}
          <div className="absolute bottom-0 left-0 w-[3px] h-full bg-primary scale-y-0 transition-transform duration-300 origin-bottom group-hover:scale-y-100" />

          {/* number */}
          <div className="mb-1.5 font-[family-name:var(--font-syne)] text-[clamp(1.625rem,7vw,2.5rem)] leading-none font-bold tracking-tighter text-foreground tabular-nums transition-colors duration-300 group-hover:text-primary md:mb-2 md:text-[clamp(2rem,min(4.5vw,6.5svh),3.75rem)] lg:text-[clamp(2rem,min(3.7vw,6.5svh),3.75rem)]">
            {s.prefix ?? ""}
            <Counter target={parseInt(s.value)} duration={2} />
            {s.suffix}
          </div>

          <div className="mb-1 text-[11px] font-semibold tracking-wide text-foreground uppercase sm:text-[13px]">
            {s.label}
          </div>
          <div className="text-[11px] leading-normal text-foreground/45 sm:text-xs dark:text-white/35">
            {s.sub}
          </div>
        </div>
      ))}
    </div>
  );
}
