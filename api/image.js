'use strict';

const IMAGE_ORIGIN = 'https://react.dclabs.my.id';
const FILE_RE = /^[A-Za-z0-9_-]{1,100}\.(?:jpe?g|png|webp)$/i;
const ALLOWED_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const MAX_BYTES = 8 * 1024 * 1024;
const TIMEOUT_MS = 12000;

function fail(res, status, message) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(JSON.stringify({ success: false, message }));
}

module.exports = async (req, res) => {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return fail(res, 405, 'Method not allowed.');
  }

  const q = req.query || {};
  const file = typeof q.f === 'string' ? q.f : '';
  if (!FILE_RE.test(file)) return fail(res, 400, 'Invalid image request.');
  const asDownload = q.download === '1';

  // The upstream URL is rebuilt from a strictly validated file name,
  // so a caller can never choose the host, scheme or path.
  const target = IMAGE_ORIGIN + '/cdn/' + file;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const upstream = await fetch(target, { redirect: 'error', signal: controller.signal });
    if (!upstream.ok) return fail(res, 404, 'Image not available.');

    const type = String(upstream.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const ext = ALLOWED_TYPES[type];
    if (!ext) return fail(res, 502, 'Unexpected image response.');

    const declared = Number(upstream.headers.get('content-length'));
    if (declared && declared > MAX_BYTES) return fail(res, 502, 'Image is too large.');

    const bytes = Buffer.from(await upstream.arrayBuffer());
    if (bytes.length === 0 || bytes.length > MAX_BYTES) return fail(res, 502, 'Unexpected image response.');

    const m = /^(\d{8,15})_/.exec(file);
    const name = 'whatsapp-dp-' + (m ? m[1] : 'profile') + '.' + ext;

    res.statusCode = 200;
    res.setHeader('Content-Type', type);
    res.setHeader('Content-Length', String(bytes.length));
    res.setHeader('Content-Disposition', (asDownload ? 'attachment' : 'inline') + '; filename="' + name + '"');
    res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=86400');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end(bytes);
  } catch (err) {
    if (err && err.name === 'AbortError') return fail(res, 504, 'The image request timed out.');
    return fail(res, 502, 'Could not retrieve the image.');
  } finally {
    clearTimeout(timer);
  }
};
