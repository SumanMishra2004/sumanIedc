import { NextResponse } from "next/server";

// Sanity removed — layout settings are now hardcoded.

const navbar = {
  iemLogoUrl: null,
  iedcLogoUrl: null,
  uemLogoUrl: null,
  links: [
    { label: "Home", href: "/" },
    { label: "About Us", href: "/about" },
    { label: "Research", href: "#" },
    { label: "Achievements", href: "/achievements" },
    { label: "Gallery", href: "/gallery" },
    { label: "Team", href: "/team" },
    { label: "Contact", href: "/contact" },
  ],
};

const footer = {
  wordmark: ["IEDC", "Research", "Lab"],
  about:
    "A multidisciplinary research lab at the frontier of computing, AI, and life sciences — shaping tomorrow through rigorous inquiry and bold collaboration.",
  socials: [
    { platform: "Twitter", url: "#" },
    { platform: "LinkedIn", url: "#" },
    { platform: "GitHub", url: "#" },
    { platform: "YouTube", url: "#" },
  ],
  links: [
    { label: "About", href: "/about" },
    { label: "Research", href: "#" },
    { label: "Achievements", href: "/achievements" },
    { label: "Gallery", href: "/gallery" },
    { label: "Team", href: "/team" },
    { label: "Contact", href: "/contact" },
  ],
  contact: {
    address: "Innovation Block, Research Park, Kolkata 700 001",
    email: "contact@iedc.edu.in",
    phone: "+91 98765 43210",
  },
};

export async function GET() {
  return NextResponse.json({ navbar, footer }, {
    headers: {
      "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=60",
    },
  });
}
