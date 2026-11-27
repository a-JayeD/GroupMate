/**
 * Profile picture storage (Supabase Storage).
 *
 * Files are never written to the Render filesystem (it is not persistent).
 * The service-role key stays on the server; the browser only ever sees the
 * resulting public image URL.
 */
const crypto = require('node:crypto');
const { createClient } = require('@supabase/supabase-js');

/**
 * Detect the real image type from the file's first bytes instead of trusting
 * the browser-supplied MIME type or file extension.
 */
function detectImageType(buffer) {
  if (!buffer || buffer.length < 12) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return { ext: 'jpg', mime: 'image/jpeg' };
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { ext: 'png', mime: 'image/png' };
  }
  if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') {
    return { ext: 'webp', mime: 'image/webp' };
  }
  return null;
}

/**
 * Returns a storage adapter, or null when Supabase is not configured
 * (uploads then respond with a clear "not configured" message).
 */
function createSupabaseStorage({ supabaseUrl, supabaseServiceRoleKey, storageBucket }) {
  if (!supabaseUrl || !supabaseServiceRoleKey) return null;

  const supabase = createClient(supabaseUrl, supabaseServiceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const bucket = supabase.storage.from(storageBucket);
  const publicPrefix = `${supabaseUrl}/storage/v1/object/public/${storageBucket}/`;

  return {
    async uploadProfilePicture(userId, buffer, type) {
      const path = `students/${userId}/${Date.now()}-${crypto.randomBytes(6).toString('hex')}.${type.ext}`;
      const { error } = await bucket.upload(path, buffer, {
        contentType: type.mime,
        cacheControl: '31536000',
        upsert: false,
      });
      if (error) throw new Error(`Storage upload failed: ${error.message}`);
      return bucket.getPublicUrl(path).data.publicUrl;
    },

    /** Best-effort removal of an old picture that this app uploaded. */
    async removeByUrl(url) {
      if (!url || !url.startsWith(publicPrefix)) return;
      const path = decodeURIComponent(url.slice(publicPrefix.length).split('?')[0]);
      const { error } = await bucket.remove([path]);
      if (error) console.warn('[storage] Could not remove old picture:', error.message);
    },
  };
}

module.exports = { detectImageType, createSupabaseStorage };
