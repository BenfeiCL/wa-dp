(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* Animated background. */
  const canvas = $('bg');
  if (canvas) {
    const context = canvas.getContext('2d');
    let width = 0;
    let height = 0;
    let points = [];
    let animationId = null;
    const pointer = { x: -9999, y: -9999 };

    function resizeCanvas() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = width * dpr;
      canvas.height = height * dpr;
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      const count = Math.min(85, Math.floor((width * height) / 16000));
      points = Array.from({ length: count }, () => ({
        x: Math.random() * width,
        y: Math.random() * height,
        vx: (Math.random() - 0.5) * 0.4,
        vy: (Math.random() - 0.5) * 0.4,
        radius: Math.random() * 1.6 + 0.7,
      }));
      if (reduceMotion) drawFrame(false);
    }

    function drawFrame(move) {
      context.clearRect(0, 0, width, height);
      const linkDistance = 130;
      const linkDistanceSquared = linkDistance * linkDistance;

      for (let i = 0; i < points.length; i++) {
        const point = points[i];
        if (move) {
          point.x += point.vx;
          point.y += point.vy;
          if (point.x < -10) point.x = width + 10;
          else if (point.x > width + 10) point.x = -10;
          if (point.y < -10) point.y = height + 10;
          else if (point.y > height + 10) point.y = -10;
        }

        for (let j = i + 1; j < points.length; j++) {
          const other = points[j];
          const dx = point.x - other.x;
          const dy = point.y - other.y;
          const distanceSquared = dx * dx + dy * dy;
          if (distanceSquared < linkDistanceSquared) {
            context.strokeStyle = 'rgba(124,155,255,' + (0.28 * (1 - distanceSquared / linkDistanceSquared)).toFixed(3) + ')';
            context.beginPath();
            context.moveTo(point.x, point.y);
            context.lineTo(other.x, other.y);
            context.stroke();
          }
        }

        const mx = point.x - pointer.x;
        const my = point.y - pointer.y;
        const pointerDistanceSquared = mx * mx + my * my;
        if (pointerDistanceSquared < 22500) {
          context.strokeStyle = 'rgba(255,255,255,' + (0.4 * (1 - pointerDistanceSquared / 22500)).toFixed(3) + ')';
          context.beginPath();
          context.moveTo(point.x, point.y);
          context.lineTo(pointer.x, pointer.y);
          context.stroke();
        }

        context.fillStyle = 'rgba(190,206,255,.85)';
        context.beginPath();
        context.arc(point.x, point.y, point.radius, 0, Math.PI * 2);
        context.fill();
      }
    }

    function loop() {
      drawFrame(true);
      animationId = requestAnimationFrame(loop);
    }

    function startLoop() {
      if (!reduceMotion && animationId === null && !document.hidden) {
        animationId = requestAnimationFrame(loop);
      }
    }

    function stopLoop() {
      if (animationId !== null) {
        cancelAnimationFrame(animationId);
        animationId = null;
      }
    }

    window.addEventListener('resize', resizeCanvas);
    window.addEventListener('pointermove', (event) => {
      pointer.x = event.clientX;
      pointer.y = event.clientY;
    }, { passive: true });
    window.addEventListener('pointerleave', () => {
      pointer.x = pointer.y = -9999;
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) stopLoop();
      else startLoop();
    });
    resizeCanvas();
    startLoop();
  }

  /* App elements. */
  const form = $('lookup-form');
  const input = $('phone');
  const fetchButton = $('fetch-btn');
  const fetchLabel = $('fetch-label');
  const cardWrap = $('card-wrap');
  const errorBox = $('error');
  const errorText = $('error-text');
  const loading = $('loading');
  const result = $('result');
  const image = $('dp-img');
  const imagePlaceholder = $('dp-placeholder');
  const downloadButton = $('download-btn');
  const downloadLabel = $('download-label');
  const resetButton = $('reset-btn');
  const toast = $('toast');

  if (!form || !input || !result || !image || !downloadButton) return;

  const NUMBER_RE = /^[1-9]\d{7,14}$/;
  const API_TIMEOUT = 15000;
  const IMAGE_TIMEOUT = 20000;
  let busy = false;
  let downloading = false;
  let current = null;
  let toastTimer = null;

  class AppError extends Error {}

  function showError(message) {
    errorText.textContent = message;
    errorBox.hidden = false;
    input.setAttribute('aria-invalid', 'true');
  }

  function clearError() {
    errorBox.hidden = true;
    errorText.textContent = '';
    input.removeAttribute('aria-invalid');
  }

  function showToast(message) {
    toast.textContent = message;
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.hidden = true; }, 4000);
  }

  function setBusy(state) {
    busy = state;
    fetchButton.disabled = state;
    fetchButton.classList.toggle('is-busy', state);
    if (cardWrap) cardWrap.classList.toggle('busy', state);
    fetchLabel.textContent = state ? 'Fetching WhatsApp Profile...' : 'Fetch Profile Picture';
    input.readOnly = state;
  }

  function validateNumber(value) {
    if (!value) return 'Please enter a WhatsApp phone number.';
    if (!/^\d+$/.test(value)) return 'Use digits only, with no spaces or symbols.';
    if (value.startsWith('0')) return 'Start with your country code, not 0 (for example 234…).';
    if (!NUMBER_RE.test(value)) return 'Enter a valid number with country code (8–15 digits).';
    return '';
  }

  async function timedFetch(url, milliseconds) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), milliseconds);
    try {
      return await fetch(url, {
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      });
    } finally {
      clearTimeout(timer);
    }
  }

  function preloadImage(source) {
    return new Promise((resolve) => {
      const probe = new Image();
      const timer = setTimeout(() => {
        probe.src = '';
        resolve(false);
      }, IMAGE_TIMEOUT);
      probe.onload = () => {
        clearTimeout(timer);
        resolve(true);
      };
      probe.onerror = () => {
        clearTimeout(timer);
        resolve(false);
      };
      probe.src = source;
    });
  }

  async function lookup(number) {
    let response;
    try {
      response = await timedFetch('/api/profile-picture?number=' + encodeURIComponent(number), API_TIMEOUT);
    } catch (error) {
      if (error && error.name === 'AbortError') throw new AppError('The request timed out. Please try again.');
      throw new AppError('Network error. Check your connection and try again.');
    }

    let data;
    try {
      data = await response.json();
    } catch (_) {
      throw new AppError('Unexpected response from the server. Please try again.');
    }

    if (!data || typeof data !== 'object') throw new AppError('Unexpected response. Please try again.');
    if (!response.ok || data.success !== true) {
      throw new AppError(typeof data.message === 'string' && data.message
        ? data.message
        : 'WhatsApp profile information is unavailable for this number.');
    }
    return data;
  }

  function setText(id, value, fallback) {
    const element = $(id);
    if (element) element.textContent = value || fallback || '';
  }

  function setSafeLink(id, value) {
    const anchor = $(id);
    if (!anchor) return;
    try {
      const url = new URL(value);
      if (url.protocol !== 'https:' || !['wa.me', 'api.whatsapp.com'].includes(url.hostname)) {
        anchor.hidden = true;
        return;
      }
      anchor.href = url.toString();
      anchor.hidden = false;
    } catch (_) {
      anchor.hidden = true;
    }
  }

  function renderProfile(data, searchedNumber, imageReady) {
    const name = data.name || (data.preview && data.preview.title) || 'WhatsApp User';
    const about = data.about || (data.preview && data.preview.description) || 'No public about information.';
    const e164 = data.e164 || ('+' + searchedNumber);
    const hasPhoto = Boolean(data.image && imageReady);
    const hasPublicProfile = data.hasPublicProfile === true;

    setText('profile-name', name);
    setText('profile-about', about);
    setText('result-number', e164);
    setText('profile-phone', e164);
    setText('profile-availability', hasPublicProfile ? 'Public profile available' : 'No public profile');
    setText('profile-source', data.source || 'Omegatech');
    setText('profile-preview', data.reachablePreview ? 'Reachable' : 'Not confirmed');
    setText('profile-preview-title', data.preview && data.preview.title, name);
    setText('profile-preview-description', data.preview && data.preview.description, about);
    setText('profile-site-name', data.preview && data.preview.siteName, 'WhatsApp');
    setText('profile-note', data.note);
    setText('profile-attribution', data.attribution ? 'Source: ' + data.attribution : 'Profile information provided by Omegatech');

    const note = $('profile-note-wrap');
    if (note) note.hidden = !data.note;

    const previewCard = $('preview-details');
    if (previewCard) previewCard.hidden = !(data.preview && (data.preview.title || data.preview.description));

    const checkedAt = data.timestamp ? new Date(data.timestamp) : null;
    setText('profile-checked', checkedAt && !Number.isNaN(checkedAt.getTime())
      ? checkedAt.toLocaleString()
      : 'Just now');

    const state = $('profile-state');
    const stateText = $('profile-state-text');
    if (stateText) stateText.textContent = hasPublicProfile ? 'Public profile found' : 'Profile details found';
    if (state) state.classList.toggle('is-unavailable', !hasPublicProfile);

    if (hasPhoto) {
      image.src = data.image;
      image.hidden = false;
      if (imagePlaceholder) imagePlaceholder.hidden = true;
    } else {
      image.removeAttribute('src');
      image.hidden = true;
      if (imagePlaceholder) imagePlaceholder.hidden = false;
    }

    const downloadPath = $('download-btn');
    downloadPath.hidden = !data.download || !hasPhoto;
    current = {
      number: searchedNumber,
      download: data.download,
    };

    setSafeLink('profile-link', data.link);
    setSafeLink('send-link', data.sendLink);
  }

  const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy) return;

    const number = input.value.replace(/\D/g, '');
    input.value = number;
    const problem = validateNumber(number);
    if (problem) {
      showError(problem);
      input.focus();
      return;
    }

    clearError();
    result.hidden = true;
    current = null;
    loading.hidden = false;
    setBusy(true);

    try {
      const data = await lookup(number);
      let imageReady = false;
      if (data.image) imageReady = await preloadImage(data.image);

      renderProfile(data, number, imageReady);
      await sleep(120);
      loading.hidden = true;
      result.hidden = false;
      result.classList.remove('reveal');
      void result.offsetWidth;
      result.classList.add('reveal');
      result.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'nearest' });

      if (data.image && !imageReady) {
        showToast('Profile details loaded, but the profile picture could not be displayed.');
      }
    } catch (error) {
      loading.hidden = true;
      showError(error instanceof AppError ? error.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  });

  input.addEventListener('input', () => {
    const cleaned = input.value.replace(/\D/g, '').slice(0, 15);
    if (cleaned !== input.value) input.value = cleaned;
    if (!errorBox.hidden) clearError();
  });

  downloadButton.addEventListener('click', async () => {
    if (downloading || !current || !current.download) return;
    downloading = true;
    downloadButton.disabled = true;
    downloadButton.classList.add('is-busy');
    downloadLabel.textContent = 'Downloading...';

    try {
      const response = await timedFetch(current.download, IMAGE_TIMEOUT);
      if (!response.ok) throw new Error('Download request failed.');
      const blob = await response.blob();
      if (!blob.type.startsWith('image/') || blob.size === 0) throw new Error('Invalid image file.');

      const extension = blob.type === 'image/png' ? 'png'
        : blob.type === 'image/webp' ? 'webp' : 'jpg';
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = objectUrl;
      anchor.download = 'whatsapp-dp-' + current.number + '.' + extension;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 10000);
    } catch (_) {
      showToast('Download failed. Fetch the profile again and retry.');
    } finally {
      downloading = false;
      downloadButton.disabled = false;
      downloadButton.classList.remove('is-busy');
      downloadLabel.textContent = 'Download HD Picture';
    }
  });

  if (resetButton) {
    resetButton.addEventListener('click', () => {
      result.hidden = true;
      result.classList.remove('reveal');
      image.removeAttribute('src');
      image.hidden = true;
      if (imagePlaceholder) imagePlaceholder.hidden = false;
      current = null;
      input.value = '';
      clearError();
      input.focus();
    });
  }
})();
        
