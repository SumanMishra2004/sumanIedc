import prisma from "@/lib/prisma"
import { auditFilter } from "@/lib/research/audit-console"
import { individualSession, managesIndividuals, csvCell } from "@/lib/research/individual-access"

export async function GET(req:Request) {
  const session=await individualSession()
  if(!managesIndividuals(session?.user.role)) return new Response(null,{status:session?403:401})
  const q=new URL(req.url).searchParams
  let where
  try { where=auditFilter(q) } catch {return Response.json({error:"Invalid date range"},{status:400})}
  const rows=await prisma.auditLog.findMany({where,orderBy:[{createdAt:"desc"},{id:"desc"}],
    select:{createdAt:true,actorEmail:true,actorRole:true,action:true,resourceType:true,resourceId:true}})
  const lines=[["Timestamp UTC","Actor","Role","Action","Resource","Resource ID"],...rows.map(r=>[r.createdAt.toISOString(),r.actorEmail,r.actorRole,r.action,r.resourceType,r.resourceId])]
  return new Response(lines.map(line=>line.map(csvCell).join(",")).join("\r\n"),{headers:{"Content-Type":"text/csv; charset=utf-8","Content-Disposition":'attachment; filename="audit.csv"',"Cache-Control":"private, no-store"}})
}
