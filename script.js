(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const form = $('lookup-form');
  const input = $('phone');
  const fetchBtn = $('fetch-btn');
  const fetchLabel = $('fetch-label');
  const errorBox = $('error');
  const errorText = $('error-text');
  const loading = $('loading');
  const result = $('result');
  const img = $('dp-img');
  const numberEl = $('result-number');
  const downloadBtn = $('download-btn');
  const downloadLabel = $('download-label');
  const resetBtn = $('reset-btn');
  const toast = $('toast');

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
    fetchBtn.disabled = state;
    fetchBtn.classList.toggle('is-busy', state);
    fetchLabel.textContent = state ? 'Fetching Profile Picture...' : 'Fetch Profile Picture';
    input.readOnly = state;
  }

  function validate(value) {
    if (!value) return 'Please enter a WhatsApp phone number.';
    if (!/^\d+$/.test(value)) return 'Use digits only, with no spaces or symbols.';
    if (value.startsWith('0')) return 'Start with your country code, not 0 (for example 234…).';
    if (!NUMBER_RE.test(value)) return 'Enter a valid number with country code (8–15 digits).';
    return '';
  }

  async function timedFetch(url, ms) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ms);
    try {
      return await fetch(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
    } finally {
      clearTimeout(timer);
    }
  }

  function preloadImage(src) {
    return new Promise((resolve, reject) => {
      const probe = new Image();
      const timer = setTimeout(() => { probe.src = ''; reject(new AppError('The image took too long to load. Please try again.')); }, IMAGE_TIMEOUT);
      probe.onload = () => { clearTimeout(timer); resolve(); };
      probe.onerror = () => { clearTimeout(timer); reject(new AppError('The profile picture could not be loaded. Please try again.')); };
      probe.src = src;
    });
  }

  async function lookup(number) {
    let res;
    try {
      res = await timedFetch('/api/profile-picture?number=' + encodeURIComponent(number), API_TIMEOUT);
    } catch (err) {
      if (err && err.name === 'AbortError') throw new AppError('The request timed out. Please try again.');
      throw new AppError('Network error. Check your connection and try again.');
    }

    let data = null;
    try { data = await res.json(); } catch (_) { /* handled below */ }

    if (!data || typeof data !== 'object') throw new AppError('Unexpected response. Please try again.');
    if (!res.ok || data.success !== true) {
      throw new AppError(typeof data.message === 'string' && data.message ? data.message : 'Profile picture unavailable for this number.');
    }
    if (typeof data.image !== 'string' || !data.image.startsWith('/api/image?') ||
        typeof data.download !== 'string' || !data.download.startsWith('/api/image?')) {
      throw new AppError('Unexpected response. Please try again.');
    }
    return data;
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy) return;

    const number = input.value.replace(/\D/g, '');
    input.value = number;
    const problem = validate(number);
    if (problem) { showError(problem); input.focus(); return; }

    clearError();
    result.hidden = true;
    current = null;
    loading.hidden = false;
    setBusy(true);

    try {
      const data = await lookup(number);
      await preloadImage(data.image);
      img.src = data.image;
      numberEl.textContent = '+' + number;
      current = { number, download: data.download };
      loading.hidden = true;
      result.hidden = false;
      result.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } catch (err) {
      loading.hidden = true;
      showError(err instanceof AppError ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  });

  input.addEventListener('input', () => {
    const cleaned = input.value.replace(/\D/g, '').slice(0, 15);
    if (cleaned !== input.value) input.value = cleaned;
    if (!errorBox.hidden) clearError();
  });

  downloadBtn.addEventListener('click', async () => {
    if (downloading || !current) return;
    downloading = true;
    downloadBtn.disabled = true;
    downloadBtn.classList.add('is-busy');
    downloadLabel.textContent = 'Downloading...';

    try {
      const res = await timedFetch(current.download, IMAGE_TIMEOUT);
      if (!res.ok) throw new Error('bad status');
      const blob = await res.blob();
      if (!blob.type.startsWith('image/') || blob.size === 0) throw new Error('bad image');

      const ext = blob.type === 'image/png' ? 'png' : blob.type === 'image/webp' ? 'webp' : 'jpg';
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'whatsapp-dp-' + current.number + '.' + ext;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch (_) {
      showToast('Download failed. Please try again.');
    } finally {
      downloading = false;
      downloadBtn.disabled = false;
      downloadBtn.classList.remove('is-busy');
      downloadLabel.textContent = 'Download HD Picture';
    }
  });

  resetBtn.addEventListener('click', () => {
    result.hidden = true;
    img.removeAttribute('src');
    current = null;
    input.value = '';
    clearError();
    input.focus();
  });
})();
