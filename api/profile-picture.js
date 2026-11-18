'use strict';

const UPSTREAM = 'https://dp.dclabs.my.id/api/pp';
const IMAGE_HOST = 'react.dclabs.my.id';
const IMAGE_PATH_RE = /^\/cdn\/([A-Za-z0-9_-]{1,100}\.(?:jpe?g|png|webp))$/i;
const NUMBER_RE = /^[1-9]\d{7,14}$/;
const TIMEOUT_MS = 10000;

// Best-effort per-instance rate limit (serverless instances do not share memory).
const WINDOW_MS = 60000;
const MAX_PER_WINDOW = 20;
const hits = new Map();

function limited(ip) {
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter((t) => now - t < WINDOW_MS);
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 5000) hits.clear();
  return recent.length > MAX_PER_WINDOW;
}

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(JSON.stringify(body));
}

function fail(res, status, message) {
  send(res, status, { success: false, message });
}

module.exports = async (req, res) => {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return fail(res, 405, 'Method not allowed.');
  }

  const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  const ip = forwarded || (req.socket && req.socket.remoteAddress) || 'unknown';
  if (limited(ip)) return fail(res, 429, 'Too many requests. Please wait a minute and try again.');

  const raw = req.query && req.query.number;
  const number = typeof raw === 'string' ? raw : '';
  if (!NUMBER_RE.test(number)) {
    return fail(res, 400, 'Enter a valid number with country code (8–15 digits, no + sign).');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const upstream = await fetch(UPSTREAM + '?number=' + number, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      redirect: 'error',
      signal: controller.signal,
    });

    if (upstream.status >= 500) return fail(res, 502, 'The service is temporarily unavailable. Please try again.');

    let data;
    try {
      data = await upstream.json();
    } catch (_) {
      return fail(res, 502, 'Unexpected response from the service. Please try again.');
    }

    if (!data || data.success !== true || typeof data.url !== 'string') {
      return fail(res, 404, 'No profile picture is available for this number.');
    }

    let imageUrl;
    try {
      imageUrl = new URL(data.url);
    } catch (_) {
      return fail(res, 502, 'Unexpected response from the service. Please try again.');
    }

    const match = IMAGE_PATH_RE.exec(imageUrl.pathname);
    if (imageUrl.protocol !== 'https:' || imageUrl.hostname !== IMAGE_HOST ||
        imageUrl.port || imageUrl.username || imageUrl.password || !match) {
      return fail(res, 502, 'Unexpected response from the service. Please try again.');
    }

    const file = match[1];
    return send(res, 200, {
      success: true,
      image: '/api/image?f=' + file,
      download: '/api/image?f=' + file + '&download=1',
    });
  } catch (err) {
    if (err && err.name === 'AbortError') return fail(res, 504, 'The request timed out. Please try again.');
    return fail(res, 502, 'Could not reach the service. Please try again.');
  } finally {
    clearTimeout(timer);
  }
};
