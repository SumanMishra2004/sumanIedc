"use client";

import { useLayoutEffect, useRef, type CSSProperties } from "react";
import Navbar from "./Navbar";
import type { HomePageData } from "@/types/content";

/**
 * NavbarWrapper component that provides proper spacing for content below the navbar.
 * The navbar has two states:
 * - Expanded: ~140px (logo strip + nav bar)
 * - Collapsed: ~45px (nav bar only, when scrolled)
 */
export default function NavbarWrapper({ children, homePageData }: { children: React.ReactNode; homePageData?: HomePageData | null }) {
  const wrapperRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const wrapper = wrapperRef.current;
    const navbar = wrapper?.querySelector("header");
    if (!wrapper || !navbar) return;

    const updateNavbarHeight = () => {
      wrapper.style.setProperty("--navbar-height", `${navbar.getBoundingClientRect().height}px`);
    };
    updateNavbarHeight();

    const observer = new ResizeObserver(updateNavbarHeight);
    observer.observe(navbar, { box: "border-box" });
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={wrapperRef} className="contents" style={{ "--navbar-height": "140px" } as CSSProperties}>
      <Navbar data={homePageData} />
      <div aria-hidden="true" className="h-[var(--navbar-height)] shrink-0" />
      <div className="flex-1 flex flex-col">{children}</div>
    </div>
  );
}
