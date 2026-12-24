/** What files Vortex accepts. Kept apart from the analysis engine so the first page loads without it. */
import { HEIF_MIME, HEIF_NAME } from './heif';

const VIDEO_MIME = ['video/mp4', 'video/quicktime', 'video/webm', 'video/x-matroska', 'video/x-m4v'];
const VIDEO_NAME = /\.(mp4|m4v|mov|webm|mkv)$/i;
export const ACCEPTED = ['image/jpeg', 'image/png', 'image/webp', ...HEIF_MIME, ...VIDEO_MIME];
/** For the file picker. Extensions are listed too, because Windows often gives .heic files no type. */
export const ACCEPT_ATTR = 'image/jpeg,image/png,image/webp,image/heic,image/heif,.jpg,.jpeg,.png,.webp,.heic,.heif,.hif,video/mp4,video/quicktime,video/webm,.mp4,.m4v,.mov,.webm,.mkv';
export const isVideoFile = (f: { type: string; name: string }) => VIDEO_MIME.includes(f.type) || (!f.type.startsWith('image/') && VIDEO_NAME.test(f.name));

export function mimeOf(file: File): string {
  if (file.type) return file.type;
  if (/\.mov$/i.test(file.name)) return 'video/quicktime';
  if (/\.(mp4|m4v)$/i.test(file.name)) return 'video/mp4';
  if (/\.(webm|mkv)$/i.test(file.name)) return 'video/webm';
  if (HEIF_NAME.test(file.name)) return 'image/heic';
  if (/\.png$/i.test(file.name)) return 'image/png';
  if (/\.webp$/i.test(file.name)) return 'image/webp';
  return 'image/jpeg';
}
export const MAX_BYTES = 25 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 200 * 1024 * 1024;

export function validateFile(file: File): string | null {
  const video = isVideoFile(file);
  const okType = ACCEPTED.includes(file.type) || /\.(jpe?g|png|webp)$/i.test(file.name) || HEIF_NAME.test(file.name) || video;
  if (!okType) return `${file.name} is not a JPG, PNG, WEBP or HEIC image, or an MP4, MOV or WebM video.`;
  if (video && file.size > MAX_VIDEO_BYTES) return `${file.name} is ${(file.size / 1048576).toFixed(1)} MB. The limit for videos is 200 MB.`;
  if (!video && file.size > MAX_BYTES) return `${file.name} is ${(file.size / 1048576).toFixed(1)} MB. The limit for pictures is 25 MB.`;
  if (file.size === 0) return `${file.name} is empty.`;
  return null;
}

