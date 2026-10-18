const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// Uploaded images are persisted to Supabase Storage when configured (works on
// serverless/read-only filesystems); otherwise they fall back to the local
// ./uploads directory for development. Nothing is written at module load time.
const LOCAL_UPLOAD_DIR = path.join(__dirname, '..', '..', 'uploads');
const DEFAULT_BUCKET = 'product-images';

let supabaseClient = null;

function storageConfig() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return { url, key, bucket: process.env.SUPABASE_STORAGE_BUCKET || DEFAULT_BUCKET };
}

function getSupabase() {
  const cfg = storageConfig();
  if (!cfg) return null;
  if (!supabaseClient) {
    const { createClient } = require('@supabase/supabase-js');
    supabaseClient = createClient(cfg.url, cfg.key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return { client: supabaseClient, bucket: cfg.bucket };
}

function usingRemoteStorage() {
  return storageConfig() !== null;
}

function buildFilename(originalName) {
  const safe = String(originalName || 'image').replace(/[^a-zA-Z0-9.\-_]/g, '_').slice(-100);
  return `${Date.now()}-${crypto.randomBytes(8).toString('hex')}-${safe}`;
}

// Persist an uploaded image (a Multer memory-storage file) and return the
// public URL/path to store in the database.
async function saveImage(file) {
  if (!file || !file.buffer) throw new Error('No image data received.');
  const filename = buildFilename(file.originalname);

  const sb = getSupabase();
  if (sb) {
    const { error } = await sb.client.storage.from(sb.bucket).upload(filename, file.buffer, {
      contentType: file.mimetype || 'application/octet-stream',
      upsert: false,
    });
    if (error) {
      const msg = error.message || String(error);
      if (/bucket.*not found|does not exist/i.test(msg)) {
        throw new Error('Supabase storage bucket not found. Create bucket "' + sb.bucket + '" and make it public (or set SUPABASE_STORAGE_BUCKET).');
      }
      throw new Error(msg);
    }
    return sb.client.storage.from(sb.bucket).getPublicUrl(filename).data.publicUrl;
  }

  if (process.env.NODE_ENV === 'production' || process.env.VERCEL) {
    throw new Error('No persistent image storage configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.');
  }

  await fs.promises.mkdir(LOCAL_UPLOAD_DIR, { recursive: true });
  await fs.promises.writeFile(path.join(LOCAL_UPLOAD_DIR, filename), file.buffer);
  return '/uploads/' + filename;
}

module.exports = { saveImage, usingRemoteStorage };
