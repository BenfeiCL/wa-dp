'use strict';

const ALLOWED_HOST = 'pps.whatsapp.net';
const ALLOWED_TYPES = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};
const MAX_BYTES = 8 * 1024 * 1024;
const TIMEOUT_MS = 12000;

function fail(res, status, message) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(JSON.stringify({ success: false, message }));
}

function validateImageUrl(value) {
  if (typeof value !== 'string' || !value || value.length > 6000) return null;

  try {
    const url = new URL(value);
    if (
      url.protocol !== 'https:' ||
      url.hostname !== ALLOWED_HOST ||
      url.port ||
      url.username ||
      url.password ||
      !url.pathname.startsWith('/v/') ||
      url.hash
    ) return null;

    return url;
  } catch (_) {
    return null;
  }
}

module.exports = async (req, res) => {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return fail(res, 405, 'Method not allowed.');
  }

  const query = req.query || {};
  const target = validateImageUrl(typeof query.src === 'string' ? query.src : '');
  if (!target) return fail(res, 400, 'Invalid or unsupported image URL.');

  const asDownload = query.download === '1';
  const rawNumber = typeof query.number === 'string' ? query.number : '';
  const number = /^[1-9]\d{7,14}$/.test(rawNumber) ? rawNumber : 'profile';

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const upstream = await fetch(target, {
      method: 'GET',
      headers: { Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8' },
      redirect: 'error',
      signal: controller.signal,
    });

    if (!upstream.ok || !upstream.body) {
      return fail(res, 404, 'The WhatsApp profile picture is no longer available. Fetch the profile again.');
    }

    const type = String(upstream.headers.get('content-type') || '')
      .split(';')[0].trim().toLowerCase();
    const extension = ALLOWED_TYPES[type];
    if (!extension) return fail(res, 502, 'The image service returned an unsupported image format.');

    const declaredLength = Number(upstream.headers.get('content-length'));
    if (declaredLength > MAX_BYTES) return fail(res, 502, 'The profile picture is larger than the 8 MB limit.');

    const reader = upstream.body.getReader();
    const chunks = [];
    let totalBytes = 0;

    while (true) {
      const part = await reader.read();
      if (part.done) break;
      totalBytes += part.value.byteLength;
      if (totalBytes > MAX_BYTES) {
        await reader.cancel().catch(() => {});
        return fail(res, 502, 'The profile picture is larger than the 8 MB limit.');
      }
      chunks.push(Buffer.from(part.value));
    }

    if (totalBytes === 0) return fail(res, 502, 'The image service returned an empty image.');

    const bytes = Buffer.concat(chunks, totalBytes);
    const filename = 'whatsapp-dp-' + number + '.' + extension;

    res.statusCode = 200;
    res.setHeader('Content-Type', type);
    res.setHeader('Content-Length', String(bytes.length));
    res.setHeader('Content-Disposition', (asDownload ? 'attachment' : 'inline') + '; filename="' + filename + '"');
    res.setHeader('Cache-Control', 'private, max-age=900');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end(bytes);
  } catch (err) {
    if (err && err.name === 'AbortError') return fail(res, 504, 'The image request timed out.');
    return fail(res, 502, 'Could not retrieve the WhatsApp profile picture.');
  } finally {
    clearTimeout(timer);
  }
};
