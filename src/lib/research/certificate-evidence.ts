import { removeGrantFile,storePrivateFile } from "./grant-file-storage"

export const evidencePrefix="/api/research/certificate/evidence/"
export async function certificatePayload(req:Request) {
  if(!req.headers.get("content-type")?.includes("multipart/form-data")) return {body:await req.json(),file:null}
  const form=await req.formData()
  const file=form.get("file")
  return {body:JSON.parse(String(form.get("data"))),file:file instanceof File?file:null}
}
export async function saveWithEvidence<T>(file:File|null,save:(url?:string)=>Promise<T>) {
  if(!file) return save()
  if(!file.size || file.size>10*1024*1024) throw new Error("Invalid evidence")
  const bytes=Buffer.from(await file.arrayBuffer())
  const valid=(file.type==="application/pdf" && bytes.subarray(0,5).toString()==="%PDF-") ||
    (file.type==="application/msword" && bytes.subarray(0,8).toString("hex")==="d0cf11e0a1b11ae1") ||
    (file.type==="application/vnd.openxmlformats-officedocument.wordprocessingml.document" && bytes.subarray(0,4).toString("hex")==="504b0304" && bytes.includes(Buffer.from("word/document.xml")))
  if(!valid) throw new Error("Invalid evidence")
  const stored=await storePrivateFile(file,process.env.APPWRITE_CERTIFICATE_BUCKET_ID)
  try {
    const result=await save(evidencePrefix+stored.fileId)
    if(result===null) await removeGrantFile(stored.storageBucketId,stored.fileId)
    return result
  } catch(error) {await removeGrantFile(stored.storageBucketId,stored.fileId);throw error}
}
