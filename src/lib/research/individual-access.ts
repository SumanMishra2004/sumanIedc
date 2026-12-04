import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'

export async function individualSession() {
  const session = await auth()
  if (!session?.user?.id) return null
  const user = await prisma.user.findUnique({ where: { id: session.user.id }, select: { id:true, role:true, email:true } })
  return user ? {user} : null
}

export function managesIndividuals(role?: string) {
  return role === 'ADMIN' || role === 'SUPERADMIN'
}

export function csvCell(value: unknown) {
  const text = String(value ?? "")
  const safe = /^[\s]*[=+@-]|^[\t\r\n]/.test(text) ? "'"+text : text
  return '"'+safe.replaceAll('"','""')+'"'
}

export class IndividualFilterError extends Error {}
export function individualFilters(q:URLSearchParams, module:"fdp"|"certificate", user:{id:string;role:string}) {
  const where:Record<string,unknown>={}
  const faculty=module==="fdp",owner=q.get("userId"),role=q.get("ownerRole")
  if(!managesIndividuals(user.role)) where.userId=user.id
  else if(owner) {
    if(!/^[a-f0-9]{24}$/i.test(owner)) throw new IndividualFilterError("Invalid owner")
    where.userId=owner
  }
  if(role) {
    if(!["STUDENT","FACULTY"].includes(role)) throw new IndividualFilterError("Invalid owner role")
    where.user={is:{role}}
  }
  const column=module+"Status",status=q.get(column),visibility=q.get("isPublic")
  if(status) {
    if(!["SUBMITTED","UNDER_REVIEW","APPROVED"].includes(status)) throw new IndividualFilterError("Invalid status")
    where[column]=status
  }
  if(visibility) {
    if(!["true","false"].includes(visibility)) throw new IndividualFilterError("Invalid visibility")
    where.isPublic=visibility==="true"
  }
  const org=faculty?"organizedBy":"offeredBy",name=q.get(org)
  if(name) where[org]={contains:name,mode:"insensitive"}
  const search=q.get("search")?.trim()
  if(search) where.OR=[...["title","description",org,"remark",...(faculty?["topic"]:[])].map(key=>({[key]:{contains:search,mode:"insensitive"}})),{keywords:{has:search}}]
  const from=q.get("startDate"),to=q.get("endDate")
  if(from||to) {
    for(const date of [from,to]) if(date && !Number.isFinite(Date.parse(date))) throw new IndividualFilterError("Invalid date")
    if(from && to && Date.parse(from)>Date.parse(to))throw new IndividualFilterError("Invalid date range")
    where[faculty?"startDate":"dateOfCompletion"]={...(from?{gte:new Date(from)}:{}),...(to?(/^\d{4}-\d{2}-\d{2}$/.test(to)?{lt:new Date(Date.parse(to)+86400000)}:{lte:new Date(to)}):{})}
  }
  return where
}
