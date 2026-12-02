import prisma from "@/lib/prisma";
import JournalClient from "./JournalClient";
import { Metadata } from "next";

export const dynamic = 'force-dynamic'
export const metadata: Metadata = {
  title: "Journal Publications | IEDC Research Lab",
  description: "Explore the international peer-reviewed journal articles, impact factors, indexing and research studies published by the faculty and student innovators of IEDC Cell.",
};

export default async function JournalPage() {
  // Only fetch journals that are explicitly public AND published
  const dbJournals = await prisma.journalPaper.findMany({
    where: {
      isPublic: true,
      teacherStatus: 'PUBLISHED',
    },
    include: {
      studentAuthors: { include: { user: true } },
      facultyAuthors: { include: { user: true } },
      journalDetails: true,
    },
    orderBy: { publicationDate: "desc" },
  });

  const formattedJournals = dbJournals.map((j) => {
    const authors = [
      ...j.facultyAuthors
        .filter((fa) => fa.user)
        .map((fa) => ({
          name: fa.user!.name || fa.user!.email || "Faculty Author",
          role: 'Faculty',
        })),
      ...j.studentAuthors.map((sa) => ({
        name: sa.user.name || sa.user.email || "Student Author",
        role: "Student",
      })),
    ];

    return {
      id: j.id,
      title: j.title,
      journalName: j.journalDetails?.journalName ?? "",
      indexing: j.journalDetails?.indexing ?? "NONE",
      quartile: j.journalDetails?.quartile ?? "NOT_APPLICABLE",
      impactFactor: j.journalDetails?.impactFactor ?? null,
      doi: j.doi,
      paperLink: j.paperLink,
      publicationDate: j.publicationDate ? j.publicationDate.toISOString() : null,
      scope: j.journalDetails?.scope ?? "INTERNATIONAL",
      abstract: j.abstract,
      keywords: j.keywords,
      authors,
    };
  });

  return <JournalClient initialJournals={formattedJournals} />;
}
