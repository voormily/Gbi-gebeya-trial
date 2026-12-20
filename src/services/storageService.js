import { fail, getAuthenticatedUserId, normalizeError, ok, withClient } from './serviceHelpers.js';

const PRODUCT_BUCKET = 'product-images';
const PROFILE_BUCKET = 'profile-avatars';
const MAX_BYTES = 2 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const EXTENSION_BY_MIME = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

export function validateImageFile(file) {
  if (!file) return 'Please select an image file.';
  if (!ALLOWED_MIME_TYPES.has(file.type)) {
    return 'Only JPEG, PNG, and WebP images are allowed.';
  }
  if (file.size > MAX_BYTES) {
    return 'Image file size must be 2 MB or smaller.';
  }
  return null;
}

export function extractStoragePathFromUrl(publicUrl, bucket = PROFILE_BUCKET) {
  if (!publicUrl || typeof publicUrl !== 'string') return null;
  const marker = `/storage/v1/object/public/${bucket}/`;
  const idx = publicUrl.indexOf(marker);
  if (idx === -1) return null;
  return decodeURIComponent(publicUrl.slice(idx + marker.length).split('?')[0]);
}

function mapStorageError(error, fallbackMessage) {
  const raw = String(error?.message || '');

  if (import.meta.env?.DEV) {
    console.error('[storage error masked]', error);
  }

  if (/bucket not found/i.test(raw)) {
    return fail('Photo uploads are temporarily unavailable. Please try again later.');
  }
  if (/row-level security|not authorized|permission|unauthorized|forbidden/i.test(raw)) {
    return fail('You do not have permission to update this image.');
  }
  if (/payload too large|exceeded the maximum allowed size|file size/i.test(raw)) {
    return fail('Image file size must be 2 MB or smaller.');
  }
  if (/mime type|invalid.*type/i.test(raw)) {
    return fail('Only JPEG, PNG, and WebP images are allowed.');
  }

  return normalizeError(error, fallbackMessage);
}

async function uploadImageToBucket(bucket, file, folderSegment, failureMessage) {
  const validationError = validateImageFile(file);
  if (validationError) return fail(validationError);

  return withClient(async (client) => {
    const { userId, error: authError } = await getAuthenticatedUserId(client);
    if (authError) return authError;

    const ext = EXTENSION_BY_MIME[file.type] || 'jpg';
    const uniqueName = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
    const path = folderSegment ? `${userId}/${folderSegment}/${uniqueName}` : `${userId}/${uniqueName}`;

    const { error: uploadError } = await client.storage
      .from(bucket)
      .upload(path, file, { contentType: file.type, upsert: false });

    if (uploadError) {
      return mapStorageError(uploadError, failureMessage);
    }

    const { data: urlData } = client.storage.from(bucket).getPublicUrl(path);
    return ok({ path, publicUrl: urlData.publicUrl });
  });
}

async function deleteImageFromBucket(bucket, path, failureMessage) {
  if (!path) return fail('Image path is required.');

  return withClient(async (client) => {
    const { error } = await client.storage.from(bucket).remove([path]);
    if (error) return mapStorageError(error, failureMessage);
    return ok(true);
  });
}

export async function uploadProductImage(file, productId = 'draft') {
  return uploadImageToBucket(PRODUCT_BUCKET, file, productId, 'Failed to upload product image.');
}

export async function deleteProductImage(path) {
  return deleteImageFromBucket(PRODUCT_BUCKET, path, 'Failed to remove product image.');
}

export async function uploadProfileImage(file) {
  return uploadImageToBucket(PROFILE_BUCKET, file, 'avatar', 'Failed to upload profile image.');
}

export async function deleteProfileImage(pathOrUrl) {
  const path = extractStoragePathFromUrl(pathOrUrl, PROFILE_BUCKET) || pathOrUrl;
  return deleteImageFromBucket(PROFILE_BUCKET, path, 'Failed to remove profile image.');
}
