import { Client, Storage, ID } from 'appwrite';

const client = new Client();

if (process.env.NEXT_PUBLIC_APPWRITE_ENDPOINT && process.env.NEXT_PUBLIC_APPWRITE_PROJECT_ID) {
  client
    .setEndpoint(process.env.NEXT_PUBLIC_APPWRITE_ENDPOINT)
    .setProject(process.env.NEXT_PUBLIC_APPWRITE_PROJECT_ID);
} else if (process.env.NEXT_PUBLIC_APPWRITE_PUBLIC_ENDPOINT && process.env.NEXT_PUBLIC_APPWRITE_PROJECT_ID) {
  // Legacy key name — keep as fallback
  client
    .setEndpoint(process.env.NEXT_PUBLIC_APPWRITE_PUBLIC_ENDPOINT)
    .setProject(process.env.NEXT_PUBLIC_APPWRITE_PROJECT_ID);
} else {
  console.warn('Appwrite environment variables are missing during build phase.');
}

const storage = new Storage(client);

export { storage, ID };

/**
 * Sanitise an Appwrite file URL.
 * Fixes double-wrapped URLs where a full URL was accidentally used as a file ID,
 * e.g. "https://cloud.appwrite.io/.../files/https://fra.cloud.appwrite.io/.../files/<id>/view?..."
 */
export function sanitizeFileUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  // Detect a second "https://" embedded inside the URL (after the initial protocol)
  const idx = url.indexOf('https://', 8);
  if (idx !== -1) {
    return url.substring(idx);
  }
  return url;
}

export async function uploadFile(file: File, bucketId = process.env.NEXT_PUBLIC_APPWRITE_BUCKET_ID) {
  if (!bucketId) throw new Error('Appwrite storage bucket is not configured');
  try {
    const uploadedFile = await storage.createFile(
      bucketId,
      ID.unique(),
      file,
    );
   
    // In Appwrite SDK v21, getFileView returns a string (URL) synchronously
    const fileUrl = storage.getFileView(bucketId, uploadedFile.$id);

    return fileUrl.toString(); // Return the file URL as a string
  } catch (error) {
    console.error('File upload failed:', error);
    throw error;
  }
}

export async function deleteFile(fileUrl: string) {
  const bucketId = process.env.NEXT_PUBLIC_APPWRITE_BUCKET_ID!;
  if (!bucketId) {
    throw new Error('Appwrite storage bucket ID is not defined');
  }
  const urlParts = fileUrl.split('/');
  // The file ID is the part right after 'files' in the URL.
  const filesIndex = urlParts.indexOf('files');
  const fileId = filesIndex !== -1 ? urlParts[filesIndex + 1] : null;
  
  if (!fileId) {
    throw new Error('Invalid file URL: could not extract file ID.');
  }

  try {
    await storage.deleteFile(bucketId, fileId);
    console.log(`File with ID ${fileId} deleted successfully.`);
  } catch (error) {
    console.error(`File deletion failed for ID ${fileId}:`, error);
    throw error;
  }
}
