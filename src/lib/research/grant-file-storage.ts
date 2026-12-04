import 'server-only'
import { Client, ID, Storage } from 'appwrite'

export function grantFileUrl(grantId: string, fileId: string) {
  return `/api/research/grant-in/${grantId}/bills/file/${encodeURIComponent(fileId)}`
}

function connection(bucket: string | null | undefined) {
  const bucketId = bucket ?? process.env.NEXT_PUBLIC_APPWRITE_BUCKET_ID ?? process.env.APPWRITE_BUCKET_ID
  const endpoint = process.env.APPWRITE_PUBLIC_ENDPOINT ?? process.env.NEXT_PUBLIC_APPWRITE_ENDPOINT ?? process.env.NEXT_PUBLIC_APPWRITE_PUBLIC_ENDPOINT
  const project = process.env.APPWRITE_PROJECT_ID ?? process.env.NEXT_PUBLIC_APPWRITE_PROJECT_ID
  const key = process.env.APPWRITE_API_KEY
  if (!bucketId || !endpoint || !project || !key) throw new Error('Grant storage is not configured')
  const client = new Client().setEndpoint(endpoint).setProject(project)
  client.headers['X-Appwrite-Key'] = key
  return { storage: new Storage(client), bucketId, endpoint, headers: { 'X-Appwrite-Project': project, 'X-Appwrite-Key': key } }
}

export async function storeGrantFile(file: File) {
  const bucket = process.env.APPWRITE_GRANT_BILL_BUCKET_ID
  return storePrivateFile(file,bucket)
}

export async function storePrivateFile(file: File,bucket: string | undefined) {
  if (!bucket) throw new Error('Configure private grant bill storage')
  const { storage, endpoint, headers } = connection(bucket)
  const metadata = await fetch(`${endpoint.replace(/\/$/, '')}/storage/buckets/${encodeURIComponent(bucket)}`, { headers, cache: 'no-store', redirect: 'error' })
  if (!metadata.ok) throw new Error('Unable to verify grant bucket permissions')
  const config = await metadata.json()
  if (!Array.isArray(config.$permissions) || config.$permissions.length) throw new Error('Grant storage requires a server-only bucket')
  const uploaded = await storage.createFile({ bucketId: bucket, fileId: ID.unique(), file, permissions: [] })
  return { fileId: uploaded.$id, storageBucketId: bucket }
}

export function readGrantFile(bucket: string | null | undefined, fileId: string) {
  const { storage, bucketId, headers } = connection(bucket)
  return fetch(storage.getFileDownload({ bucketId, fileId }), { headers, cache: 'no-store', redirect: 'error' })
}

export function removeGrantFile(bucket: string | null | undefined, fileId: string) {
  const { storage, bucketId } = connection(bucket)
  return storage.deleteFile({ bucketId, fileId })
}
