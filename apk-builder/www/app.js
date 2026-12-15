const $ = (id) => document.getElementById(id);

const els = {
  form: $('url-form'),
  input: $('video-url'),
  fetchBtn: $('fetch-btn'),
  hint: $('platform-hint'),
  saveLocation: $('save-location'),
  qualityBlock: $('quality-block'),
  preview: $('preview'),
  thumb: $('thumb'),
  duration: $('duration'),
  platformTag: $('platform-tag'),
  title: $('video-title'),
  meta: $('video-meta'),
  note: $('quality-note'),
  alert: $('alert'),
  alertText: $('alert-text'),
  progress: $('progress-panel'),
  progressStatus: $('progress-status'),
  progressPercent: $('progress-percent'),
  progressFill: $('progress-fill'),
  progressSpeed: $('progress-speed'),
  progressEta: $('progress-eta'),
  result: $('result'),
  resultHeading: $('result-heading'),
  resultName: $('result-name'),
  resultSize: $('result-size'),
  resultPath: $('result-path'),
  folderBtn: $('folder-btn'),
  saveBtn: $('save-btn'),
  downloadBtn: $('download-btn'),
  downloadLabel: $('download-label'),
  resetBtn: $('reset-btn'),
  enginePill: $('engine-pill'),
  engineText: $('engine-text'),
};

const PLATFORM_NAMES = {
  youtube: 'YouTube',
  instagram: 'Instagram',
  tiktok: 'TikTok',
  snapchat: 'Snapchat',
};

const HINTS = {
  youtube: 'YouTube links: youtube.com/watch?v=… or youtu.be/…',
  instagram: 'Instagram links: a post, reel or TV link copied from the app.',
  tiktok: 'TikTok links: a video link from share → copy link (vm.tiktok.com works too).',
  snapchat: 'Snapchat links: public Spotlight videos (spotlight.snapchat.com/…).',
};

const QUALITY_LABELS = {
  best: 'Download in best quality',
  q2k: 'Download in 2K / 1440p',
  q1080: 'Download in Full HD / 1080p',
  q720: 'Download in HD / 720p',
  audio: 'Download MP3 audio',
};

const QUALITY_TARGET = { best: 0, q2k: 1440, q1080: 1080, q720: 720, audio: 0 };

// The packaged Android app loads the UI from its own storage, so API calls
// must go to a reachable server. The server URL can come from a query string
// (?api=https://host), a global set by the app shell, or stay relative.
const API_BASE = (() => {
  try {
    const fromQuery = new URLSearchParams(location.search).get('api');
    const configured = fromQuery || window.APP_API_BASE || '';
    return configured ? configured.replace(/\/$/, '') : '';
  } catch {
    return '';
  }
})();

let selectedPlatform = 'youtube';
let selectedQuality = 'q1080';
let currentInfo = null;
let activeJobId = null;
let pollTimer = null;
let pollFailures = 0;

/* ---------------------------------------------------------------- */
async function api(path, options = {}) {
  const response = await fetch(`${API_BASE}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  let data = {};
  try {
    data = await response.json();
  } catch {
    /* empty body */
  }
  if (!response.ok) {
    throw new Error(data.error || `Request failed (${response.status}).`);
  }
  return data;
}

function hide(...nodes) {
  nodes.forEach((node) => { node.hidden = true; });
}

function show(...nodes) {
  nodes.forEach((node) => { node.hidden = false; });
}

function showError(message) {
  els.alertText.textContent = message;
  show(els.alert);
}

function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '—';
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h
    ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    : `${m}:${String(s).padStart(2, '0')}`;
}

function formatSize(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function detectPlatform(value) {
  const match = value.match(/(?:https?:\/\/)?(?:www\.)?(youtube\.com|youtu\.be|youtube-nocookie\.com|instagram\.com|ig\.me|tiktok\.com|snapchat\.com)/i);
  if (!match) return null;
  const host = match[1].toLowerCase();
  if (host.includes('youtube') || host === 'youtu.be') return 'youtube';
  if (host.includes('instagram') || host === 'ig.me') return 'instagram';
  if (host.includes('tiktok')) return 'tiktok';
  return 'snapchat';
}

function setPlatform(platform) {
  selectedPlatform = platform;
  document.querySelectorAll('.platform').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.platform === platform);
  });
  els.hint.textContent = HINTS[platform];
}

function setQuality(quality) {
  const btn = document.querySelector(`.quality[data-quality="${quality}"]`);
  if (!btn || btn.classList.contains('disabled')) return;
  selectedQuality = quality;
  document.querySelectorAll('.quality').forEach((b) => {
    b.classList.toggle('active', b.dataset.quality === quality);
  });
  els.downloadLabel.textContent = QUALITY_LABELS[quality];
  updateQualityNote();
}

function updateQualityNote() {
  if (!currentInfo) {
    els.note.textContent = '';
    return;
  }
  const target = QUALITY_TARGET[selectedQuality];
  const max = currentInfo.maxHeight;
  if (selectedQuality === 'audio') {
    els.note.textContent = 'Audio only — the video track is discarded.';
  } else if (selectedQuality === 'best') {
    els.note.textContent = max ? `Source available up to ${max}p.` : '';
  } else if (!currentInfo.qualities[selectedQuality] || (max && max < target)) {
    els.note.textContent = `${target}p is not in the source — the highest available quality will be saved instead.`;
  } else {
    els.note.textContent = '';
  }
}

function stopPolling() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

function resetAll() {
  stopPolling();
  activeJobId = null;
  currentInfo = null;
  els.input.value = '';
  hide(els.alert, els.preview, els.qualityBlock, els.progress, els.result, els.downloadBtn, els.resetBtn);
  els.fetchBtn.disabled = false;
  els.fetchBtn.classList.remove('loading');
  els.downloadBtn.disabled = false;
  els.downloadBtn.classList.remove('loading');
  setQuality('best');
  els.input.focus();
}

/* ---------------------------------------------------------------- */
els.form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const url = els.input.value.trim();
  if (!url) {
    showError('Paste a video link first.');
    return;
  }

  hide(els.alert, els.preview, els.qualityBlock, els.progress, els.result, els.downloadBtn, els.resetBtn);
  els.fetchBtn.disabled = true;
  els.fetchBtn.classList.add('loading');

  try {
    const info = await api(`/api/info?url=${encodeURIComponent(url)}`);
    currentInfo = info;

    els.title.textContent = info.title;
    els.meta.textContent = info.uploader ? `by ${info.uploader}` : 'Public video';
    els.duration.textContent = formatDuration(info.duration);
    els.platformTag.textContent = PLATFORM_NAMES[info.platform] || 'Video';

    if (info.thumbnail) {
      els.thumb.src = info.thumbnail;
      els.thumb.onerror = () => { els.thumb.removeAttribute('src'); };
    } else {
      els.thumb.removeAttribute('src');
    }

    document.querySelectorAll('.quality').forEach((btn) => {
      const available = info.qualities[btn.dataset.quality];
      btn.classList.toggle('disabled', !available);
      btn.title = available ? '' : 'Not available for this video';
    });
    if (!info.qualities[selectedQuality]) selectedQuality = 'q1080';

    show(els.preview, els.qualityBlock, els.downloadBtn, els.resetBtn);
    setQuality(selectedQuality);
  } catch (err) {
    showError(err.message);
  } finally {
    els.fetchBtn.disabled = false;
    els.fetchBtn.classList.remove('loading');
  }
});

els.input.addEventListener('input', () => {
  const detected = detectPlatform(els.input.value);
  if (detected && detected !== selectedPlatform) setPlatform(detected);
});

document.querySelectorAll('.platform').forEach((btn) => {
  btn.addEventListener('click', () => setPlatform(btn.dataset.platform));
});

document.querySelectorAll('.quality').forEach((btn) => {
  btn.addEventListener('click', () => setQuality(btn.dataset.quality));
});

els.downloadBtn.addEventListener('click', async () => {
  const url = els.input.value.trim();
  if (!url || !currentInfo) {
    showError('Get the video details first.');
    return;
  }

  stopPolling();
  hide(els.alert, els.result);
  show(els.progress);
  els.downloadBtn.disabled = true;
  els.downloadBtn.classList.add('loading');
  els.progressFill.style.width = '0%';
  els.progressPercent.textContent = '0%';
  els.progressStatus.textContent = 'Preparing download…';
  els.progressSpeed.textContent = '—';
  els.progressEta.textContent = '';

  try {
    const job = await api('/api/jobs', {
      method: 'POST',
      body: JSON.stringify({ url, quality: selectedQuality, title: currentInfo.title }),
    });
    activeJobId = job.id;
    pollFailures = 0;
    pollTimer = setInterval(pollJob, 600);
    pollJob();
  } catch (err) {
    hide(els.progress);
    els.downloadBtn.disabled = false;
    els.downloadBtn.classList.remove('loading');
    showError(err.message);
  }
});

async function pollJob() {
  if (!activeJobId) return;
  try {
    const job = await api(`/api/jobs/${encodeURIComponent(activeJobId)}`);

    if (job.status === 'downloading') {
      els.progressStatus.textContent = 'Downloading…';
    } else if (job.status === 'preparing') {
      els.progressStatus.textContent = 'Finding the best stream…';
    } else if (job.status === 'retrying') {
      els.progressStatus.textContent = 'Retrying with another connection…';
    } else if (job.status === 'finalizing') {
      els.progressStatus.textContent = 'Optimizing for playback…';
    }

    const percent = Math.max(0, Math.min(100, Number(job.progress) || 0));
    els.progressPercent.textContent = `${Math.round(percent)}%`;
    els.progressFill.style.width = `${percent}%`;
    els.progressSpeed.textContent = job.speed ? `Speed ${job.speed}` : '';
    els.progressEta.textContent = job.eta ? `ETA ${job.eta}` : '';

    if (job.status === 'done') {
      stopPolling();
      hide(els.progress);
      els.downloadBtn.disabled = false;
      els.downloadBtn.classList.remove('loading');
      els.resultName.textContent = job.filename || 'video.mp4';
      els.resultSize.textContent = formatSize(job.size);

      if (job.savedPath) {
        if (window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()) {
          els.resultHeading.textContent = 'Saved to phone Downloads';
          els.resultPath.textContent = job.filename || 'video.mp4';
          els.folderBtn.hidden = true;
          show(els.result);
          saveFile();
        } else {
          els.resultHeading.textContent = 'Saved to Downloads';
          els.resultPath.textContent = job.savedPath;
          els.folderBtn.hidden = false;
          show(els.result);
        }
      } else {
        els.resultHeading.textContent = 'Download ready';
        els.resultPath.textContent = '';
        els.folderBtn.hidden = true;
        show(els.result);
        saveFile();
      }
    } else if (job.status === 'error') {
      stopPolling();
      hide(els.progress);
      els.downloadBtn.disabled = false;
      els.downloadBtn.classList.remove('loading');
      showError(job.error || 'The download failed. Please try again.');
    }
  } catch (err) {
    // A single failed status check should not abandon a running download.
    pollFailures += 1;
    if (/not found/i.test(err.message) || pollFailures >= 5) {
      stopPolling();
      hide(els.progress);
      els.downloadBtn.disabled = false;
      els.downloadBtn.classList.remove('loading');
      showError(err.message || 'Lost track of the download. Please try again.');
    }
  }
}

function saveFile() {
  if (!activeJobId) return;
  const fileUrl = `${API_BASE}/api/jobs/${encodeURIComponent(activeJobId)}/file`;
  if (window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()) {
    // Let Android's browser/DownloadManager put the file in the phone's Downloads.
    window.open(fileUrl, '_system');
    return;
  }
  const link = document.createElement('a');
  link.href = fileUrl;
  link.download = els.resultName.textContent || 'video.mp4';
  document.body.appendChild(link);
  link.click();
  link.remove();
}

els.saveBtn.addEventListener('click', saveFile);
els.folderBtn.addEventListener('click', async () => {
  if (!activeJobId) return;
  try {
    await api(`/api/jobs/${encodeURIComponent(activeJobId)}/reveal`, { method: 'POST' });
  } catch (err) {
    showError(err.message);
  }
});
els.resetBtn.addEventListener('click', resetAll);

/* ---------------------------------------------------------------- */
api('/api/health')
  .then((health) => {
    const online = health.ok && health.youtube !== 'engine unavailable';
    els.enginePill.classList.add(online ? 'online' : 'offline');
    els.engineText.textContent = online
      ? `${health.youtube}${health.ffmpeg ? ' • FFmpeg ready' : ' • FFmpeg missing'}`
      : 'Engine unavailable — run npm run setup';
    if (health.saveDir) els.saveLocation.textContent = `Finished videos go to: ${health.saveDir}`;
  })
  .catch(() => {
    els.enginePill.classList.add('offline');
    els.engineText.textContent = window.APP_API_BASE
      ? 'Server unreachable — check server URL'
      : 'Set a server URL to continue';
  });
