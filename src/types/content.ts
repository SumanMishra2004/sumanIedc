/**
 * Content types previously sourced from Sanity.
 * Now used as plain data-shape contracts for static/DB-driven content.
 */

export interface HomePageData {
  heroBackground: string | null;
  heroTagline: string | null;
  heroMissionBlurb: string | null;
  aboutEyebrow: string | null;
  aboutHeading: string | null;
  aboutBody: string | null;
  aboutCtaLabel: string | null;
}

export interface MilestoneData {
  _id: string;
  year: string;
  tag: string;
  title: string;
  description: string;
  details: string[];
  iconName: string;
  orderRank: number;
}

export interface GallerySlideData {
  _id: string;
  label: string;
  category: string;
  description: string;
  year: string;
  accentColor: string;
  image: string | null;
  orderRank: number;
}

export interface ContactPageData {
  pageDescription: string;
  connectDescription: string;
  location: string;
  emails: string[];
  phones: { label: string; number: string }[];
  workingHours: string;
}

export interface SanityTeamMember {
  _id: string;
  name: string;
  designation: string;
  department: string;
  areasOfExpertise: string[];
  photo: string | null;
  email: string | null;
  linkedinUrl: string | null;
  githubUrl: string | null;
  orderRank: number;
}

export interface TeamPageContent {
  eyebrow: string;
  heading: string;
  description: string;
}
