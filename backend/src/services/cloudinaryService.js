import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { v2 as cloudinary } from 'cloudinary';
import { env } from '../config/env.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const persistentQuestionImagesDir = path.resolve(__dirname, '../../uploads/question_images');

function getCloudinaryInstance() {
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME || env.cloudinary?.cloudName;
  const apiKey = process.env.CLOUDINARY_API_KEY || env.cloudinary?.apiKey;
  const apiSecret = process.env.CLOUDINARY_API_SECRET || env.cloudinary?.apiSecret;
  const cloudinaryUrl = process.env.CLOUDINARY_URL || env.cloudinary?.url;

  if (cloudName && apiKey && apiSecret) {
    cloudinary.config({
      cloud_name: cloudName,
      api_key: apiKey,
      api_secret: apiSecret,
      secure: true,
    });
    return true;
  } else if (cloudinaryUrl) {
    cloudinary.config({
      cloudinary_url: cloudinaryUrl,
      secure: true,
    });
    return true;
  }
  return false;
}

const MIME_TO_EXT = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/svg+xml': '.svg',
};

/**
 * Saves a Data URI image buffer into Docker-mounted persistent storage
 * (/app/uploads/question_images/<uuid>.<ext>) when external object storage is unavailable.
 * Never returns raw base64 strings so DB rows always reference immutable URLs.
 */
async function saveImageToPersistentVolume(fileInput, prefix = 'qimg') {
  const match = /^data:([^;]+);base64,(.+)$/s.exec(String(fileInput || '').trim());
  if (!match) {
    throw new Error('Unsupported image payload: persistent storage requires a valid image Data URI or remote URL.');
  }

  const mime = match[1].toLowerCase();
  const ext = MIME_TO_EXT[mime] || '.png';
  const buffer = Buffer.from(match[2], 'base64');
  if (!buffer || buffer.length === 0) {
    throw new Error('Uploaded image buffer is empty.');
  }

  if (!fs.existsSync(persistentQuestionImagesDir)) {
    await fs.promises.mkdir(persistentQuestionImagesDir, { recursive: true });
  }

  const safePrefix = String(prefix || 'qimg').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 32);
  const uniqueId = `${safePrefix}_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;
  const filename = `${uniqueId}${ext}`;
  const destPath = path.join(persistentQuestionImagesDir, filename);

  await fs.promises.writeFile(destPath, buffer);
  const publicUrl = `/uploads/question_images/${filename}`;

  return {
    url: publicUrl,
    secure_url: publicUrl,
    public_id: `volume:${filename}`,
    format: ext.replace('.', ''),
    storage: 'persistent_volume',
    is_fallback: false,
  };
}

/**
 * Uploads an image (Base64 data URI, file buffer, or HTTP URL) to Cloudinary
 * or, if Cloudinary is not configured, persists it atomically to /app/uploads/question_images.
 *
 * @param {string} fileInput - Base64 Data URL (e.g. data:image/png;base64,...), URL, or local file path
 * @param {object} customOptions - Custom Cloudinary upload options (e.g. folder, public_id)
 * @returns {Promise<{ url: string, secure_url: string, public_id: string, format?: string, storage?: string }>}
 */
export const uploadImageToCloudinary = async (fileInput, customOptions = {}) => {
  if (!fileInput) {
    throw new Error('No image file or data URI provided for upload.');
  }

  const trimmed = String(fileInput).trim();
  if (/^(https?:\/\/|\/uploads\/)/i.test(trimmed)) {
    return {
      url: trimmed,
      secure_url: trimmed,
      public_id: customOptions.public_id || `existing_${Date.now()}`,
      storage: trimmed.startsWith('/uploads/') ? 'persistent_volume' : 'external_url',
      is_fallback: false,
    };
  }

  const isConfigured = getCloudinaryInstance();

  if (!isConfigured) {
    if (trimmed.startsWith('data:image/')) {
      return await saveImageToPersistentVolume(trimmed, customOptions.folder?.split('/').pop() || 'qimg');
    }
    throw new Error('Cloudinary is not configured and input is not an uploadable Data URI.');
  }

  try {
    const uniqueSuffix = `${Date.now()}_${crypto.randomBytes(5).toString('hex')}`;
    const generatedPublicId = customOptions.public_id || `edv_${uniqueSuffix}`;
    const uploadOptions = {
      folder: 'edvedum/questions',
      resource_type: 'image',
      allowed_formats: ['jpg', 'jpeg', 'png', 'webp', 'svg', 'gif'],
      transformation: [{ width: 1400, height: 1400, crop: 'limit', quality: 'auto' }],
      overwrite: false,
      unique_filename: true,
      invalidate: true,
      ...customOptions,
      public_id: generatedPublicId,
    };

    const result = await cloudinary.uploader.upload(trimmed, uploadOptions);
    const finalUrl = result?.secure_url || result?.url;
    if (!finalUrl) {
      throw new Error('Cloudinary upload succeeded without returning a permanent URL.');
    }

    return {
      url: finalUrl,
      secure_url: finalUrl,
      public_id: result.public_id,
      format: result.format,
      width: result.width,
      height: result.height,
      storage: 'cloudinary',
      is_fallback: false,
    };
  } catch (error) {
    console.error('[Cloudinary Upload Error]', error);
    // Only fall back to durable persistent volume if Cloudinary call fails on a valid Data URI
    if (trimmed.startsWith('data:image/')) {
      console.warn('[Cloudinary Upload Fallback] Storing image in Docker persistent volume instead.');
      return await saveImageToPersistentVolume(trimmed, customOptions.folder?.split('/').pop() || 'qimg');
    }
    throw new Error(error.message || 'Failed to upload image to Cloudinary');
  }
};

/**
 * Helper to process an image string (e.g., logo_url).
 * If it's a Base64 string (`data:image/...`), it uploads it to Cloudinary and returns the CDN HTTPS URL.
 * If it's already an HTTP URL or empty, it returns it directly.
 * 
 * @param {string} imageInput
 * @param {string} folder
 * @returns {Promise<string>} - The final Cloudinary CDN HTTPS URL or original URL
 */
export const processAndUploadImage = async (imageInput, folder = 'edvedum/institutions') => {
  if (!imageInput) return '';

  // If it's a Base64 data URI, upload to Cloudinary
  if (typeof imageInput === 'string' && imageInput.startsWith('data:image/')) {
    try {
      const res = await uploadImageToCloudinary(imageInput, { folder });
      return res.secure_url || res.url;
    } catch (err) {
      console.error('[Cloudinary Upload Error]', err?.message || err);
      return imageInput;
    }
  }

  // Already a CDN or external HTTP URL
  return imageInput;
};

/**
 * Deletes an image from Cloudinary by its public_id.
 * 
 * @param {string} publicId
 */
export const deleteImageFromCloudinary = async (publicId) => {
  if (!publicId || publicId.startsWith('local_')) return null;
  try {
    return await cloudinary.uploader.destroy(publicId);
  } catch (error) {
    console.error('[Cloudinary Delete Error]', error);
    return null;
  }
};

export default {
  uploadImageToCloudinary,
  processAndUploadImage,
  deleteImageFromCloudinary,
};
