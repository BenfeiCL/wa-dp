'use strict';

const OMEGATECH_ENDPOINT = 'https://api.omegatech.app/api/tools/whatsapp-profile';
const NUMBER_RE = /^[1-9]\d{7,14}$/;
const TIMEOUT_MS = 12000;

// Best-effort per-instance rate limit. Use shared storage for a global limit.
const WINDOW_MS = 60000;
const MAX_PER_WINDOW = 20;
const hits = new Map();

function limited(ip) {
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter((time) => now - time < WINDOW_MS);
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
  return send(res, status, { success: false, message });
}

function safeProfileImage(value) {
  if (typeof value !== 'string' || !value) return null;

  try {
    const url = new URL(value);
    if (
      url.protocol !== 'https:' ||
      url.hostname !== 'pps.whatsapp.net' ||
      url.port ||
      url.username ||
      url.password ||
      !url.pathname.startsWith('/v/') ||
      url.hash
    ) return null;

    return url.toString();
  } catch (_) {
    return null;
  }
}

function safeWhatsAppLink(value, fallback) {
  if (typeof value !== 'string' || !value) return fallback;

  try {
    const url = new URL(value);
    const allowed = url.hostname === 'wa.me' || url.hostname === 'api.whatsapp.com';
    if (url.protocol !== 'https:' || !allowed || url.username || url.password || url.port) {
      return fallback;
    }
    return url.toString();
  } catch (_) {
    return fallback;
  }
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
    const endpoint = new URL(OMEGATECH_ENDPOINT);
    endpoint.searchParams.set('number', number);

    const upstream = await fetch(endpoint, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      redirect: 'error',
      signal: controller.signal,
    });

    if (!upstream.ok) {
      return fail(res, upstream.status >= 500 ? 502 : 404,
        'The profile lookup service could not find a profile for this number.');
    }

    let payload;
    try {
      payload = await upstream.json();
    } catch (_) {
      return fail(res, 502, 'Unexpected response from the profile lookup service.');
    }

    const profile = payload && payload.data;
    if (!payload || payload.success !== true || !profile || typeof profile !== 'object') {
      const message = payload && typeof payload.message === 'string' && payload.message
        ? payload.message
        : 'No WhatsApp profile information is available for this number.';
      return fail(res, 404, message);
    }

    const profilePic = safeProfileImage(profile.profilePic) || safeProfileImage(
      profile.preview && profile.preview.image
    );
    const imageQuery = profilePic ? '/api/image?src=' + encodeURIComponent(profilePic) : null;
    const downloadQuery = profilePic
      ? imageQuery + '&download=1&number=' + encodeURIComponent(number)
      : null;

    const e164 = typeof profile.e164 === 'string' && /^\+[1-9]\d{7,14}$/.test(profile.e164)
      ? profile.e164
      : '+' + number;

    const defaultProfileLink = 'https://wa.me/' + number;
    const defaultSendLink = 'https://api.whatsapp.com/send?phone=' + number;

    return send(res, 200, {
      success: true,
      number: typeof profile.number === 'string' ? profile.number : number,
      e164,
      name: typeof profile.name === 'string' ? profile.name.trim() : '',
      about: typeof profile.about === 'string' ? profile.about.trim() : '',
      hasPublicProfile: profile.hasPublicProfile === true,
      image: imageQuery,
      download: downloadQuery,
      link: safeWhatsAppLink(profile.link, defaultProfileLink),
      sendLink: safeWhatsAppLink(profile.sendLink, defaultSendLink),
      preview: {
        title: profile.preview && typeof profile.preview.title === 'string' ? profile.preview.title : '',
        description: profile.preview && typeof profile.preview.description === 'string' ? profile.preview.description : '',
        siteName: profile.preview && typeof profile.preview.siteName === 'string' ? profile.preview.siteName : 'WhatsApp',
        finalUrl: safeWhatsAppLink(profile.preview && profile.preview.finalUrl, defaultSendLink),
        httpStatus: Number.isInteger(profile.preview && profile.preview.httpStatus)
          ? profile.preview.httpStatus
          : null,
      },
      note: typeof profile.note === 'string' ? profile.note : null,
      reachablePreview: profile.reachablePreview === true,
      source: typeof payload.source === 'string' ? payload.source : 'Omegatech',
      timestamp: typeof payload.timestamp === 'string' ? payload.timestamp : null,
      attribution: typeof payload.attribution === 'string' ? payload.attribution : null,
    });
  } catch (err) {
    if (err && err.name === 'AbortError') {
      return fail(res, 504, 'The profile lookup timed out. Please try again.');
    }
    return fail(res, 502, 'Could not reach the profile lookup service. Please try again.');
  } finally {
    clearTimeout(timer);
  }
};
          
