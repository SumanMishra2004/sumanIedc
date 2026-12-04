import prisma from "@/lib/prisma"
import { individualSession,managesIndividuals } from "@/lib/research/individual-access"
import { readGrantFile } from "@/lib/research/grant-file-storage"
import { evidencePrefix } from "@/lib/research/certificate-evidence"

export async function GET(req:Request,ctx:{params:Promise<{fileId:string}>}) {
  const session=await individualSession()
  if(!session) return new Response(null,{status:401})
  const {fileId}=await ctx.params
  if(!/^[a-zA-Z0-9._-]{1,36}$/.test(fileId)) return new Response(null,{status:400})
  const staff=managesIndividuals(session.user.role)
  if(!staff && !["FACULTY","STUDENT"].includes(session.user.role))return new Response(null,{status:403})
  const record=await prisma.certificate.findFirst({where:{documentUrl:evidencePrefix+fileId,...(staff?{}:{userId:session.user.id})},select:{id:true}})
  if(!record) return new Response(null,{status:404})
  const bucket=process.env.APPWRITE_CERTIFICATE_BUCKET_ID
  if(!bucket) return new Response(null,{status:503})
  const file=await readGrantFile(bucket,fileId)
  if(!file.ok) return new Response(null,{status:502})
  return new Response(file.body,{headers:{"Content-Type":file.headers.get("content-type")??"application/octet-stream","Content-Disposition":"attachment","Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}})
}
