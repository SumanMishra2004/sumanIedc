import { redirect } from "next/navigation"
import { revalidatePath } from "next/cache"
import prisma from "@/lib/prisma"
import { individualSession,managesIndividuals } from "@/lib/research/individual-access"
import { auditFilter,safeAuditSnapshot } from "@/lib/research/audit-console"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"

const path="/dashboard/admin/audit-logs"
async function annotate(form:FormData) {
  "use server"
  const session=await individualSession()
  if(!session || !managesIndividuals(session.user.role)) redirect("/dashboard")
  const id=String(form.get("id")),reason=String(form.get("reason")??"").trim()
  if(!reason || reason.length>1000 || !/^[a-f0-9]{24}$/i.test(id)) throw new Error("Invalid annotation")
  const original=await prisma.auditLog.findUniqueOrThrow({where:{id}})
  await prisma.auditLog.create({data:{resourceType:original.resourceType,resourceId:original.resourceId,actorId:session.user.id,actorEmail:session.user.email,actorRole:session.user.role,
    action:"AUDIT_ANNOTATION",reason,metadata:{originalAuditId:id}}})
  revalidatePath(path)
}
export default async function AuditLogsPage({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}) {
  const session=await individualSession()
  if(!session) redirect("/login")
  if(!managesIndividuals(session.user.role)) redirect("/dashboard")
  const q=new URLSearchParams()
  for(const [k,v] of Object.entries(await searchParams)) if(typeof v==="string" && v) q.set(k,v)
  let where
  try {where=auditFilter(q)} catch {return <p>Invalid date range. <a href={path}>Reset filters</a></p>}
  const total=await prisma.auditLog.count({where}), pages=Math.max(1,Math.ceil(total/25))
  const page=Math.min(pages,Math.max(1,Math.trunc(Number(q.get("page")))||1))
  const [rows,groups]=await Promise.all([prisma.auditLog.findMany({where,orderBy:[{createdAt:"desc"},{id:"desc"}],skip:(page-1)*25,take:25}),
    prisma.auditLog.groupBy({where,by:["resourceType"],_count:{id:true}})])
  const activities=await prisma.auditLog.findMany({where,select:{createdAt:true,actorRole:true,action:true}})
  const totals=(key:(row:typeof activities[number])=>string)=>Object.entries(activities.reduce<Record<string,number>>((counts,row)=>{const k=key(row);counts[k]=(counts[k]??0)+1;return counts},Object.create(null))).sort()
  const link=(n:number)=>{const v=new URLSearchParams(q);v.set("page",String(n));return path+"?"+v}
  return <main className="space-y-5 p-6"><h1 className="text-2xl font-semibold">Institutional audit log</h1>
    <form className="grid gap-3 sm:grid-cols-4">{Object.entries({actor:"Actor email or ID",actorRole:"Actor role",action:"Action",resourceType:"Resource type",resourceId:"Resource ID",from:"From (UTC)",to:"Through (UTC)"}).map(([k,label])=><label key={k}>{label}<Input name={k} defaultValue={q.get(k)??""} type={["from","to"].includes(k)?"date":"text"}/></label>)}<Button className="self-end">Apply filters</Button></form>
    <div className="flex flex-wrap gap-4"><strong>{total} entries</strong>{groups.map(g=><span key={g.resourceType}>{g.resourceType} · {g._count.id}</span>)}<a className="underline" href={"/api/admin/audit-logs?"+q}>Export CSV</a></div>
    <details><summary>Activity by month, role and action</summary><div className="grid gap-4 sm:grid-cols-3">{[totals(r=>r.createdAt.toISOString().slice(0,7)),totals(r=>r.actorRole??"System"),totals(r=>r.action)].map((group,i)=><section key={i}><h2>{["Month (UTC)","Actor role","Action"][i]}</h2>{group.map(([label,count])=><p key={label}>{label} · {count}</p>)}</section>)}</div></details>
    <p className="text-sm text-muted-foreground">Journal and Book Chapter have separate record histories. <a className="underline" href="/dashboard/admin/journals">Journal history</a> · <a className="underline" href="/dashboard/admin/book-chapters">Book Chapter history</a></p>
    {rows.map(r=><details className="rounded-md border bg-card p-3" key={r.id}><summary>{r.createdAt.toISOString()} · {r.action} · {r.actorEmail??r.actorId??"System"}</summary>
      <p>{r.actorRole} · {r.resourceType} · {r.resourceId}</p><a className="underline" href={path+"?"+new URLSearchParams({resourceId:r.resourceId,resourceType:r.resourceType})}>Resource timeline</a>
      {r.reason && <p>{r.reason}</p>}<pre className="overflow-auto">{JSON.stringify({before:safeAuditSnapshot(r.oldValue),after:safeAuditSnapshot(r.newValue),metadata:safeAuditSnapshot(r.metadata)},null,2)}</pre>
      <form action={annotate} className="flex gap-2"><input type="hidden" name="id" value={r.id}/><Input name="reason" required maxLength={1000} aria-label="Explanatory correction"/><Button>Add annotation</Button></form></details>)}
    {!rows.length && <p>No entries match these filters.</p>}<nav className="flex gap-3">{page>1&&<a href={link(page-1)}>Previous</a>} Page {page} of {pages} {page<pages&&<a href={link(page+1)}>Next</a>}</nav></main>
}
