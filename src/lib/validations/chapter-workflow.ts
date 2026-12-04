import { z } from 'zod'

export const requestTypes = ['UPDATE', 'UPGRADE', 'PUBLISH', 'UNPUBLISH'] as const
export const upgrades = ['PAPER_PUBLICATION', 'BOOK_METADATA', 'PAPER_AND_METADATA'] as const
export const objectId = z.string().regex(/^[0-9a-f]{24}$/, 'Expected a MongoDB ObjectId')
export const emailAddress = z.email().max(254).transform(email => email.toLowerCase())
const label = z.string().trim().min(1).max(250)
const comment = z.string().trim().min(1).max(2000)
const optionalLabel = label.nullable().optional()
const website = z.url({ protocol: /^https?$/ }).max(2048).refine(value => {
  const url = new URL(value)
  return !url.username && !url.password
}, 'URLs cannot contain credentials').nullable().optional()
const money = z.number().finite().min(0).max(1000000000).nullable().optional()

function storedFile(bucket: string | undefined) {
  return website.refine(value => {
    if (!value) return true
    const endpoint = process.env.NEXT_PUBLIC_APPWRITE_ENDPOINT ?? process.env.NEXT_PUBLIC_APPWRITE_PUBLIC_ENDPOINT
    const project = process.env.NEXT_PUBLIC_APPWRITE_PROJECT_ID
    if (!endpoint || !bucket || !project || !URL.canParse(endpoint)) return false
    const configured = new URL(endpoint)
    const file = new URL(value)
    const prefix = configured.pathname.replace(/\/$/, '') + '/storage/buckets/' + encodeURIComponent(bucket) + '/files/'
    return file.origin === configured.origin && file.pathname.startsWith(prefix) &&
      /^[a-zA-Z0-9._-]+\/view$/.test(file.pathname.slice(prefix.length)) && file.searchParams.get('project') === project
  }, 'Upload this file to the configured Appwrite bucket')
}
const coverBucket = process.env.NEXT_PUBLIC_APPWRITE_BUCKET_ID
const manuscriptBucket = process.env.NEXT_PUBLIC_APPWRITE_BOOK_CHAPTER_DOCUMENT_BUCKET_ID ?? process.env.NEXT_PUBLIC_APPWRITE_JOURNAL_DOCUMENT_BUCKET_ID

export const paperFields = z.strictObject({
  title: label,
  abstract: z.string().trim().max(12000).nullable().optional(),
  keywords: z.array(label.max(100)).max(25),
  imageUrl: storedFile(coverBucket),
  documentUrl: storedFile(manuscriptBucket === coverBucket ? undefined : manuscriptBucket),
  paperLink: website,
  publicationDate: z.iso.date().nullable().optional(),
  doi: z.string().trim().max(250).regex(/^10\.\d{4,9}\/[-._;()/:A-Z0-9]+$/i).nullable().optional(),
  registrationFees: money,
  reimbursement: money,
})

export const venueFields = z.strictObject({
  bookTitle: optionalLabel, publisher: optionalLabel, isbnIssn: optionalLabel,
})

const author = z.strictObject({
  id: objectId.optional(),
  userId: objectId.nullable().optional(),
  name: optionalLabel,
  email: emailAddress.nullable().optional(),
  institution: optionalLabel,
  department: optionalLabel,
})
export const teamFields = z.strictObject({
  students: z.array(author.extend({ role: z.enum(['TEAM_LEAD', 'AUTHOR']) })).min(1).max(50),
  faculty: z.array(author.extend({ designation: optionalLabel, role: z.enum(['PI', 'CO_PI']) })).max(50),
})
export const submission = z.strictObject({
  paper: paperFields,
  venue: venueFields,
  team: teamFields,
  grantIds: z.array(objectId).max(30).optional(),
  submit: z.boolean().default(true),
})
const patch = z.strictObject({ paper: paperFields.partial(), venue: venueFields.partial() }).partial()
export const editSubmission = patch.extend({ team: teamFields.optional(), revision: z.number().int().nonnegative() })
export const revisionInput = z.strictObject({ revision: z.number().int().nonnegative() })
export const reasonInput = revisionInput.extend({ reason: comment })
export const decisionInput = revisionInput.extend({ comment: comment.optional() })
export const linkInput = revisionInput.extend({ membershipId: objectId, userId: objectId, group: z.enum(['student', 'faculty']) })
export const requestInput = revisionInput.extend({
  type: z.enum(requestTypes),
  upgradeTarget: z.enum(upgrades).optional(),
  description: label,
  reason: comment,
  proposedChanges: patch.optional(),
}).superRefine((value, ctx) => {
  const paper = Object.keys(value.proposedChanges?.paper ?? {}).length > 0
  const venue = Object.keys(value.proposedChanges?.venue ?? {}).length > 0
  const valid = value.type === 'UPGRADE'
    ? (value.upgradeTarget === 'PAPER_PUBLICATION' && paper && !venue ||
      value.upgradeTarget === 'BOOK_METADATA' && venue && !paper ||
      value.upgradeTarget === 'PAPER_AND_METADATA' && paper && venue)
    : !value.upgradeTarget && (value.type === 'UPDATE' ? paper && !venue : !value.proposedChanges)
  if (!valid) ctx.addIssue({ code: 'custom', path: ['proposedChanges'], message: 'Provide changes for the selected request type and target' })
})
export const requestDecision = revisionInput.extend({ action: z.enum(['review', 'approve', 'reject', 'clarify', 'respond', 'cancel']), comment: comment.optional() })
export const requestListFilters = z.strictObject({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  queue: z.enum(['own', 'editorial']).default('own'),
  query: z.string().trim().max(150).optional(),
  type: z.enum(requestTypes).optional(),
  status: z.enum(['PENDING', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'CANCELLED']).optional(),
})
export const chapterFilters = z.strictObject({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  query: z.string().trim().max(150).optional(),
  scope: z.enum(['created', 'author', 'pi', 'piQueue', 'lead', 'editorial', 'awaitingPi', 'legacy', 'all']).optional(),
  state: z.enum(['PUBLISHED', 'UNPUBLISHED']).optional(),
  review: z.enum(['PENDING', 'UNDER_REVIEW', 'APPROVED', 'CHANGES_REQUESTED', 'REJECTED']).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  sort: z.enum(['newest', 'oldest', 'title', 'updated']).default('newest'),
  authorId: objectId.optional(),
  piId: objectId.optional(),
  deleted: z.enum(['active', 'deleted', 'all']).default('active'),
}).refine(value => !value.from || !value.to || value.from <= value.to, 'Date range is out of order')

export type SubmissionInput = z.infer<typeof submission>
export type EditInput = z.infer<typeof editSubmission>
export type RequestInput = z.infer<typeof requestInput>
export type ChapterFilters = z.infer<typeof chapterFilters>
export type TeamInput = z.infer<typeof teamFields>

export const publicSnapshot = z.object({
  title: z.string(), abstract: z.string().nullable(), keywords: z.array(z.string()),
  imageUrl: website, paperLink: website, publicationDate: z.iso.date().nullable(),
  doi: z.string().nullable(),
  venue: venueFields,
  authors: z.array(z.object({ name: z.string(), role: z.enum(['TEAM_LEAD', 'AUTHOR', 'PI', 'CO_PI']) })),
})
export type PublicSnapshot = z.infer<typeof publicSnapshot>
