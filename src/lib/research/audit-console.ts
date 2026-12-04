import type { Prisma } from "@prisma/client"
export function auditFilter(q: URLSearchParams): Prisma.AuditLogWhereInput {
  const where: Prisma.AuditLogWhereInput = {}
  for (const key of ["action","resourceType","resourceId","actorRole"] as const) {
    const value=q.get(key)?.trim()
    if(value) where[key]={contains:value,mode:"insensitive"}
  }
  const actor=q.get("actor")?.trim()
  if(actor) where.OR=[{actorId:actor},{actorEmail:{contains:actor,mode:"insensitive"}}]
  const from=q.get("from"), to=q.get("to")
  if(from || to) {
    for(const date of [from,to]) if(date && (!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date)))) throw new Error("Invalid date")
    if(from && to && from>to) throw new Error("End date precedes start date")
    where.createdAt={...(from?{gte:new Date(from)}:{}),...(to?{lt:new Date(Date.parse(to)+86400000)}:{})}
  }
  return where
}

export function safeAuditSnapshot(value: Prisma.JsonValue): Record<string,string|number|boolean|null> {
  if(!value || Array.isArray(value) || typeof value!=="object") return {}
  const result:Record<string,string|number|boolean|null>={}
  for(const key of ["id","ownerId","status","eventStatus","role","isPublic","stage","amount","grantInStatus","billStatus","originalAuditId"]) {
    const field=value[key]
    if(field===null || typeof field==="boolean" || typeof field==="number" || typeof field==="string" && /^[\w. -]{1,100}$/.test(field)) result[key]=field
  }
  return result
}
