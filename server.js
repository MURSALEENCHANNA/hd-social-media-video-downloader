import express from 'express';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { YtDlp, helpers } from 'ytdlp-nodejs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const TMP_DIR = path.join(os.tmpdir(), 'hd-video-grabber');
const PORT = Number(process.env.PORT) || 3000;

// On hosted deployments (Railway/Render/Fly) the server is not the visitor's
// PC, so "Saved to Downloads" and the folder buttons make no sense there.
const HOSTED = Boolean(
  process.env.RAILWAY_ENVIRONMENT ||
    process.env.RENDER ||
    process.env.FLY_APP_NAME ||
    process.env.HOSTED === '1',
);

await fsp.mkdir(TMP_DIR, { recursive: true });

const COMMIT = (process.env.RAILWAY_GIT_COMMIT_SHA || process.env.APP_COMMIT || '')
  .trim()
  .slice(0, 40) || null;

/* ------------------------------------------------------------------ *
 * Optional YouTube cookies. Datacenter IPs (Railway, Render, Fly) are
 * frequently hit with "Sign in to confirm you're not a bot". Supplying
 * a cookies.txt exported from an account you control fixes that.
 * Set YTDLP_COOKIES to a file path, raw Netscape cookie text, or the
 * base64 form of that text. Cookie values are never logged or returned
 * by the API - only a boolean status is exposed.
 * ------------------------------------------------------------------ */
let COOKIES_STATUS = 'not-set';
const COOKIES_PATH = (() => {
  let raw = (process.env.YTDLP_COOKIES || '').trim();
  if (!raw) return null;
  try {
    // Tolerate values pasted into dashboards with surrounding quotes.
    if (
      (raw.startsWith('"') && raw.endsWith('"')) ||
      (raw.startsWith("'") && raw.endsWith("'"))
    ) {
      raw = raw.slice(1, -1).trim();
    }
    if (!raw.includes('\n') && fs.existsSync(raw)) {
      COOKIES_STATUS = 'file';
      return raw;
    }

    let text = raw;
    if (!text.startsWith('# Netscape')) {
      // Base64 is the usual way to paste cookies.txt into an env dashboard.
      const compact = text.replace(/\s+/g, '');
      if (/^[A-Za-z0-9+/]+={0,2}$/.test(compact)) {
        const decoded = Buffer.from(compact, 'base64').toString('utf8');
        if (decoded.includes('\t')) text = decoded;
      }
    }
    if (!text.includes('\t')) {
      COOKIES_STATUS = 'invalid';
      console.warn('[cookies] YTDLP_COOKIES is set but is not a valid Netscape cookie file; ignoring it.');
      return null;
    }

    const file = path.join(TMP_DIR, 'cookies.txt');
    fs.writeFileSync(file, text, { mode: 0o600 });
    try {
      fs.chmodSync(file, 0o600);
    } catch {
      /* Windows does not support POSIX file modes. */
    }
    COOKIES_STATUS = 'loaded';
    return file;
  } catch (err) {
    COOKIES_STATUS = 'error';
    // Never include the variable's value in logs.
    console.error('[cookies] Could not prepare YTDLP_COOKIES:', err?.message || err);
    return null;
  }
})();

// Where finished videos land. Override with DOWNLOAD_DIR if Windows sends
// your Downloads folder somewhere unusual (for example into OneDrive).
function detectSaveDir() {
  if (process.env.DOWNLOAD_DIR) return process.env.DOWNLOAD_DIR;
  const standard = path.join(os.homedir(), 'Downloads');
  if (fs.existsSync(standard)) return standard;
  return path.join(os.tmpdir(), 'hd-video-grabber-saved');
}

const SAVE_DIR = detectSaveDir();
await fsp.mkdir(SAVE_DIR, { recursive: true });

/* ------------------------------------------------------------------ *
 * Binary discovery. The npm package ships the yt-dlp executable and
 * `npm run setup` can fetch FFmpeg on machines that do not have it.
 * ------------------------------------------------------------------ */
const localBinDir = path.join(__dirname, 'node_modules', 'ytdlp-nodejs', 'bin');
const exe = (name) => name + (process.platform === 'win32' ? '.exe' : '');

function resolveBinary(found, name) {
  if (found && fs.existsSync(found)) return found;
  const local = path.join(localBinDir, exe(name));
  return fs.existsSync(local) ? local : undefined;
}

const ytdlpBin = resolveBinary(helpers.findYtdlpBinary(), 'yt-dlp');
const ffmpegBin = resolveBinary(helpers.findFFmpegBinary(), 'ffmpeg');

if (!ytdlpBin) {
  console.error('[setup] yt-dlp binary missing. Run: npm run setup');
}
if (!ffmpegBin) {
  console.warn('[setup] FFmpeg missing. HD/2K merging may fail. Run: npm run setup');
}

const ytdlp = new YtDlp({ binaryPath: ytdlpBin, ffmpegPath: ffmpegBin });

let ytdlpVersion = null;
try {
  ytdlpVersion = execFileSync(ytdlpBin, ['--version'], { encoding: 'utf8' }).trim();
} catch {
  /* reported by /api/health as null */
}

/* ------------------------------------------------------------------ *
 * Playback compatibility. yt-dlp copies streams as-is, so some sources
 * (TikTok/Instagram HEVC, YouTube VP9/AV1) end up inside an MP4 that
 * many phones and desktop players cannot decode, which looks like
 * "audio plays but the picture stays black". Re-encode only when needed.
 * ------------------------------------------------------------------ */
function probeCodecs(file) {
  return new Promise((resolve) => {
    if (!ffmpegBin) return resolve({ video: null, audio: null });
    const child = spawn(ffmpegBin, ['-hide_banner', '-i', file], { windowsHide: true });
    let out = '';
    child.stderr.on('data', (chunk) => { out += chunk.toString(); });
    child.on('error', () => resolve({ video: null, audio: null }));
    child.on('close', () => {
      const video = out.match(/Video:\s*([a-zA-Z0-9]+)/);
      const audio = out.match(/Audio:\s*([a-zA-Z0-9]+)/);
      resolve({
        video: video ? video[1].toLowerCase() : null,
        audio: audio ? audio[1].toLowerCase() : null,
      });
    });
  });
}

function transcodeForPlayback(input, output) {
  return new Promise((resolve, reject) => {
    const args = [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-i', input,
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '192k',
      '-movflags', '+faststart',
      output,
    ];
    const child = spawn(ffmpegBin, args, { windowsHide: true });
    let err = '';
    child.stderr.on('data', (chunk) => { err += chunk.toString(); });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`FFmpeg conversion failed: ${err.slice(-300)}`));
    });
  });
}

async function ensurePlayable(file, jobId) {
  if (!ffmpegBin) return file;
  const { video, audio } = await probeCodecs(file);
  const videoOk = !video || video === 'h264';
  const audioOk = !audio || ['aac', 'mp3'].includes(audio);
  if (videoOk && audioOk) return file;

  const output = path.join(TMP_DIR, `${jobId}.playable.mp4`);
  await transcodeForPlayback(file, output);
  await fsp.rm(file, { force: true }).catch(() => {});
  return output;
}

/* ------------------------------------------------------------------ *
 * Download configuration
 * ------------------------------------------------------------------ */
const FORMATS = {
  best: 'bestvideo[ext=mp4][vcodec^=avc1]+bestaudio[ext=m4a]/bestvideo[ext=mp4]+bestaudio[ext=m4a]/bestvideo+bestaudio/best',
  q2k: 'bestvideo[height<=1440][ext=mp4][vcodec^=avc1]+bestaudio[ext=m4a]/bestvideo[height<=1440][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height<=1440]+bestaudio/best[height<=1440]/best',
  q1080: 'bestvideo[height<=1080][ext=mp4][vcodec^=avc1]+bestaudio[ext=m4a]/bestvideo[height<=1080][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height<=1080]+bestaudio/best[height<=1080]/best',
  q720: 'bestvideo[height<=720][ext=mp4][vcodec^=avc1]+bestaudio[ext=m4a]/bestvideo[height<=720][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height<=720]+bestaudio/best[height<=720]/best',
  audio: 'bestaudio/best',
};

const ALLOWED_HOSTS = [
  'youtube.com',
  'youtu.be',
  'youtube-nocookie.com',
  'instagram.com',
  'ig.me',
  'tiktok.com',
  'snapchat.com',
];

const MAX_CONCURRENT_JOBS = 3;
const MAX_STORED_JOBS = 100;
const JOB_TTL_MS = 60 * 60 * 1000;

const jobs = new Map();
let activeJobs = 0;

const PROXY = (process.env.YTDLP_PROXY || '').trim();

function baseOptions(extra = {}) {
  const { rawArgs = [], ...rest } = extra;
  return {
    noPlaylist: true,
    noWarnings: true,
    noColor: true,
    socketTimeout: 20,
    retries: 2,
    ...(COOKIES_PATH ? { cookies: COOKIES_PATH } : {}),
    ...(PROXY ? { proxy: PROXY } : {}),
    ...rest,
    rawArgs: ['--js-runtimes', `node:${process.execPath}`, ...rawArgs],
  };
}

function parseUrl(raw) {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    throw Object.assign(new Error('Paste a video link first.'), { status: 400 });
  }
  const trimmed = raw.trim();
  if (trimmed.length > 2048) {
    throw Object.assign(new Error('That link is too long.'), { status: 400 });
  }

  let url;
  try {
    url = new URL(trimmed.includes('://') ? trimmed : `https://${trimmed}`);
  } catch {
    throw Object.assign(new Error('That does not look like a valid link.'), { status: 400 });
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw Object.assign(new Error('Only http and https links are supported.'), { status: 400 });
  }

  const host = url.hostname.toLowerCase();
  const allowed = ALLOWED_HOSTS.some(
    (domain) => host === domain || host.endsWith(`.${domain}`),
  );
  if (!allowed) {
    throw Object.assign(
      new Error('Only YouTube, Instagram, TikTok and Snapchat links are supported.'),
      { status: 400 },
    );
  }

  return { url: url.toString(), host };
}

function platformFor(host) {
  if (host.includes('youtube') || host === 'youtu.be') return 'youtube';
  if (host.includes('instagram') || host === 'ig.me') return 'instagram';
  if (host.includes('tiktok')) return 'tiktok';
  if (host.includes('snapchat')) return 'snapchat';
  return 'video';
}

function sanitizeFilename(name) {
  return (
    String(name || 'video')
      .replace(/[<>:"\\|?*\u0000-\u001f]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 80) || 'video'
  );
}

async function uniquePath(target) {
  const ext = path.extname(target);
  const base = target.slice(0, target.length - ext.length);
  let candidate = target;
  let counter = 1;
  while (fs.existsSync(candidate)) {
    candidate = `${base} (${counter++})${ext}`;
  }
  return candidate;
}

async function saveToDownloads(file, filename) {
  const target = await uniquePath(path.join(SAVE_DIR, filename));
  await fsp.copyFile(file, target);
  return target;
}

function friendlyError(err) {
  const msg = String(err?.message || err || '');
  const rules = [
    [/sign in to confirm you.?re not a bot|confirm you.?re not a bot/i, 'YouTube refused this request with a bot check. This is usually short-lived — wait a minute and try again.'],
    [/sign in to confirm|requires authentication|private video/i, 'This video needs sign-in or is private. Use a public link instead.'],
    [/video unavailable|this video is unavailable|removed/i, 'This video is unavailable. It may have been removed.'],
    [/unsupported url/i, 'That link is not supported. Copy the direct video link and try again.'],
    [/requested format is not available/i, 'That quality is not available for this video. Try another quality.'],
    [/could not resolve|failed to resolve|getaddrinfo|could not contact dns/i, 'Could not reach the site (DNS lookup failed). Check the server\'s internet connection and try again.'],
    [/unable to extract next\.js data/i, 'Snapchat changed its page format, so this link cannot be read right now. Snapchat downloads are temporarily unavailable.'],
    [/unable to extract|unable to download webpage/i, 'The site blocked metadata extraction. Try again in a moment.'],
    [/403|forbidden|unable to download video data/i, 'The site blocked this stream (403). I retried with several connection methods — try another link or wait a minute.'],
    [/429|too many requests|rate limit/i, 'The site is rate-limiting requests. Wait a minute and try again.'],
    [/ip address is blocked|blocked from accessing/i, 'This site is blocking requests from your network. Try another link or network.'],
    [/ffmpeg|postprocess|merging/i, 'Could not merge the HD streams. Run `npm run setup` to install FFmpeg, then retry.'],
    [/no file was produced|empty file|file is empty/i, 'The download finished without a usable video file. Please try again.'],
    [/drm|protected/i, 'This video is protected and cannot be downloaded.'],
    [/network|econn|timeout|timed out|socket/i, 'Network error. Check your connection and try again.'],
  ];
  for (const [pattern, text] of rules) {
    if (pattern.test(msg)) return text;
  }
  // Strip technical wrappers so the UI never shows a misleading "success"
  // line from a tool wrapper, only a plain, useful message.
  const cleaned = msg
    .split('\n')[0]
    .replace(/^yt-dlp exited with code \d+:\s*/i, '')
    .replace(/^ERROR:\s*/i, '')
    .trim()
    .slice(0, 300);
  return cleaned || 'Something went wrong. Please try again.';
}

function publicJob(job) {
  return {
    id: job.id,
    status: job.status,
    progress: job.progress,
    speed: job.speed || null,
    eta: job.eta || null,
    filename: job.filename || null,
    savedPath: HOSTED ? null : job.savedPath || null,
    size: job.size || null,
    quality: job.quality,
    error: job.error || null,
  };
}

// YouTube sometimes answers a 403 or a bot-check for the media URL chosen by
// one player client while another client works. Datacenter IPs (Railway et al.)
// hit this most; try several clients before giving up.
const RETRY_VARIANTS = [
  {},
  { extractorArgs: { youtube: ['player_client=tv_embedded'] } },
  { extractorArgs: { youtube: ['player_client=android_vr'] } },
  { extractorArgs: { youtube: ['player_client=web_embedded'] } },
  { extractorArgs: { youtube: ['player_client=tv'] } },
  { extractorArgs: { youtube: ['player_client=ios'] } },
  { extractorArgs: { youtube: ['player_client=web_safari'] } },
  { extractorArgs: { youtube: ['player_client=web_creator'] } },
  { extractorArgs: { youtube: ['player_client=mweb'] } },
  // Last resort: one progressive stream (no DASH merge, no separate audio URL).
  { progressive: true },
];

function progressiveFormat(quality) {
  if (quality === 'audio') return 'bestaudio/best';
  const cap = { q2k: 1440, q1080: 1080, q720: 720 }[quality];
  return cap
    ? `best[height<=${cap}][ext=mp4]/best[height<=${cap}]/best`
    : 'best[ext=mp4]/best';
}

const RETRY_BASE_MS = 600;
const RETRY_CAP_MS = 4000;
const INFO_RETRY_LIMIT = 6;

// Exponential backoff with jitter, capped so a blocked request does not
// keep a visitor waiting forever.
function retryDelay(attempt) {
  const base = Math.min(RETRY_CAP_MS, RETRY_BASE_MS * 2 ** attempt);
  return base + Math.floor(Math.random() * 300);
}

// The "Get video" step (metadata) hits the same YouTube bot-check as the
// download itself. Without retries here the UI fails before the job even
// starts, so rotate player clients for metadata too.
async function getInfoWithRetry(url, platform) {
  const variants = RETRY_VARIANTS.filter((variant) => !variant.progressive);
  const usable = platform === 'youtube' ? variants.slice(0, INFO_RETRY_LIMIT) : [{}, {}, {}];
  let lastError = null;

  for (let attempt = 0; attempt < usable.length; attempt += 1) {
    try {
      return await ytdlp.getInfoAsync(
        url,
        baseOptions({ flatPlaylist: true, noCookiesFromBrowser: true, ...usable[attempt] }),
      );
    } catch (err) {
      lastError = err;
      if (!isBlockedMediaError(err) || attempt === usable.length - 1) break;
      const wait = retryDelay(attempt);
      console.warn(`[info] attempt ${attempt + 1} blocked; retrying in ${Math.round(wait / 1000)}s…`);
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }

  throw lastError;
}

async function clearTempFor(jobId) {
  const entries = await fsp.readdir(TMP_DIR).catch(() => []);
  await Promise.all(
    entries
      .filter((name) => name.startsWith(`${jobId}.`))
      .map((name) => fsp.rm(path.join(TMP_DIR, name), { force: true }).catch(() => {})),
  );
}

function isBlockedMediaError(err) {
  const msg = String(err?.message || err);
  return /403|forbidden|unable to download video data|sign in to confirm|not a bot|player response|requested format is not available|failed to extract/i.test(msg);
}

async function runJob(job) {
  activeJobs += 1;
  job.status = 'preparing';

  try {
    let lastError = null;

    for (let attempt = 0; attempt < RETRY_VARIANTS.length; attempt += 1) {
      try {
        await clearTempFor(job.id);
        const { progressive, ...variantOptions } = RETRY_VARIANTS[attempt];

        const options = baseOptions({
          format: progressive ? progressiveFormat(job.quality) : FORMATS[job.quality],
          mergeOutputFormat: 'mp4',
          output: path.join(TMP_DIR, `${job.id}.%(ext)s`).replace(/\\/g, '/'),
          retries: 3,
          fragmentRetries: 3,
          extractorRetries: 3,
          onProgress: (p) => {
            if (!p) return;
            if (Number.isFinite(p.percentage)) job.progress = Math.min(99, Math.round(p.percentage));
            if (p.speed_str) job.speed = p.speed_str;
            if (p.eta_str) job.eta = p.eta_str;
          },
          ...variantOptions,
          ...(job.quality === 'audio'
            ? { extractAudio: true, audioFormat: 'mp3' }
            : {}),
        });

        job.status = attempt === 0 ? 'downloading' : 'retrying';
        const result = await ytdlp.downloadAsync(job.url, options);
        const downloaded = (result.filePaths || []).find((p) => p && fs.existsSync(p));
        if (!downloaded) throw new Error('Download finished but no file was produced.');

        job.progress = 99;
        job.status = 'finalizing';
        const file =
          job.quality === 'audio' ? downloaded : await ensurePlayable(downloaded, job.id);

        const meta = (result.info || []).find((item) => item?.title) || {};
        const ext = path.extname(file).slice(1) || 'mp4';
        job.file = file;
        job.filename = `${sanitizeFilename(meta.title || job.title || 'video')}.${ext}`;
        job.size = fs.statSync(file).size;
        if (!HOSTED) {
          try {
            job.savedPath = await saveToDownloads(file, job.filename);
          } catch (saveErr) {
            // The browser-download fallback still works if the folder is locked.
            console.error(`[job ${job.id}] could not save to Downloads:`, saveErr?.message || saveErr);
          }
        }
        job.progress = 100;
        job.status = 'done';
        return;
      } catch (err) {
        lastError = err;
        if (!isBlockedMediaError(err) || attempt === RETRY_VARIANTS.length - 1) break;
        console.warn(`[job ${job.id}] attempt ${attempt + 1} blocked; trying another client…`);
        await new Promise((resolve) => setTimeout(resolve, retryDelay(attempt)));
      }
    }

    job.status = 'error';
    job.error = friendlyError(lastError);
    console.error(`[job ${job.id}]`, lastError?.message || lastError);
  } finally {
    activeJobs -= 1;
  }
}

/* ------------------------------------------------------------------ *
 * HTTP API
 * ------------------------------------------------------------------ */
const app = express();
app.disable('x-powered-by');

// The packaged Android app runs from its own origin, so allow cross-origin API calls.
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});
app.use(express.json({ limit: '16kb' }));

// Lightweight per-IP throttle for the API only.
const hits = new Map();
app.use('/api', (req, res, next) => {
  // Progress polling is frequent by design and does no expensive work.
  const requestPath = req.originalUrl.split('?')[0];
  if (req.method === 'GET' && /^\/api\/jobs\/[^/]+$/.test(requestPath)) return next();

  const key = req.ip || 'unknown';
  const now = Date.now();
  const recent = (hits.get(key) || []).filter((t) => now - t < 60_000);
  if (recent.length >= 60) {
    return res.status(429).json({ error: 'Too many requests. Please slow down.' });
  }
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 500) hits.clear();
  next();
});

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    youtube: ytdlpVersion ? `yt-dlp ${ytdlpVersion}` : 'engine unavailable',
    ffmpeg: Boolean(ffmpegBin),
    saveDir: SAVE_DIR,
    hosted: HOSTED,
    cookies: Boolean(COOKIES_PATH),
    cookiesStatus: COOKIES_STATUS,
    proxy: Boolean(PROXY),
    commit: COMMIT,
    maxConcurrent: MAX_CONCURRENT_JOBS,
  });
});

app.get('/api/info', async (req, res) => {
  let parsed;
  try {
    parsed = parseUrl(req.query.url);
  } catch (err) {
    return res.status(err.status || 400).json({ error: err.message });
  }

  try {
    const info = await getInfoWithRetry(parsed.url, platformFor(parsed.host));

    if (info?._type === 'playlist' || Array.isArray(info?.entries)) {
      return res.status(400).json({
        error: 'Playlists and channels are not supported. Open a single video instead.',
      });
    }

    const formats = Array.isArray(info.formats) ? info.formats : [];
    const heights = formats
      .map((f) => Number(f.height))
      .filter((h) => Number.isFinite(h) && h > 0);
    const maxHeight = heights.length ? Math.max(...heights) : 0;
    const protectedVideo =
      Boolean(info._has_drm) || formats.some((f) => f.has_drm === true);

    if (protectedVideo) {
      return res.status(400).json({ error: 'This video is DRM-protected and cannot be downloaded.' });
    }
    if (formats.length === 0) {
      return res.status(400).json({ error: 'No downloadable video formats were found for this link.' });
    }

    const thumbs = Array.isArray(info.thumbnails) ? info.thumbnails : [];
    const thumbnail = info.thumbnail || thumbs.at(-1)?.url || null;

    res.json({
      platform: platformFor(parsed.host),
      id: info.id || null,
      title: info.title || 'Untitled video',
      uploader: info.uploader || info.channel || null,
      duration: Number(info.duration) || 0,
      thumbnail,
      maxHeight,
      qualities: {
        best: true,
        q2k: heights.some((h) => h >= 1440),
        q1080: heights.some((h) => h >= 1080),
        q720: heights.some((h) => h >= 720),
        audio: formats.some((f) => f.acodec && f.acodec !== 'none') || formats.length > 0,
      },
    });
  } catch (err) {
    console.error('[info]', err?.message || err);
    res.status(502).json({ error: friendlyError(err) });
  }
});

app.post('/api/jobs', async (req, res) => {
  let parsed;
  try {
    parsed = parseUrl(req.body?.url);
  } catch (err) {
    return res.status(err.status || 400).json({ error: err.message });
  }

  const quality = Object.hasOwn(FORMATS, req.body?.quality) ? req.body.quality : 'q1080';
  if (activeJobs >= MAX_CONCURRENT_JOBS) {
    return res.status(503).json({ error: 'A few downloads are already running. Try again in a moment.' });
  }

  if (jobs.size >= MAX_STORED_JOBS) {
    const oldest = [...jobs.entries()].sort((a, b) => a[1].createdAt - b[1].createdAt)[0];
    if (oldest) {
      if (oldest[1].file) fsp.rm(oldest[1].file, { force: true }).catch(() => {});
      jobs.delete(oldest[0]);
    }
  }

  const id = crypto.randomUUID();
  const job = {
    id,
    url: parsed.url,
    quality,
    title: String(req.body?.title || '').slice(0, 200),
    status: 'queued',
    progress: 0,
    createdAt: Date.now(),
    file: null,
    filename: null,
    savedPath: null,
    size: null,
    error: null,
  };
  jobs.set(id, job);
  res.status(202).json({ id });

  runJob(job);
});

app.get('/api/jobs/:id', (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job) return res.status(404).json({ error: 'Download not found.' });
  res.json(publicJob(job));
});

app.get('/api/jobs/:id/file', (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job || job.status !== 'done' || !job.file || !fs.existsSync(job.file)) {
    return res.status(404).json({ error: 'File is not ready or has expired.' });
  }
  res.download(job.file, job.filename || 'video.mp4');
});

app.post('/api/jobs/:id/reveal', (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job || !job.savedPath || !fs.existsSync(job.savedPath)) {
    return res.status(404).json({ error: 'Saved file not found.' });
  }

  try {
    if (process.platform === 'win32') {
      spawn('explorer', [`/select,${job.savedPath}`], { detached: true, stdio: 'ignore' }).unref();
    } else if (process.platform === 'darwin') {
      spawn('open', ['-R', job.savedPath], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [path.dirname(job.savedPath)], { detached: true, stdio: 'ignore' }).unref();
    }
    res.json({ ok: true, path: job.savedPath });
  } catch {
    res.status(500).json({ error: 'Could not open the folder.' });
  }
});

app.use(express.static(PUBLIC_DIR, { index: 'index.html', maxAge: 0 }));

app.get('/{*path}', (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

// Housekeeping: forget old jobs and their temporary files.
setInterval(() => {
  const cutoff = Date.now() - JOB_TTL_MS;
  for (const [id, job] of jobs) {
    if (job.createdAt < cutoff && job.status !== 'downloading' && job.status !== 'preparing') {
      if (job.file) fsp.rm(job.file, { force: true }).catch(() => {});
      jobs.delete(id);
    }
  }
}, 10 * 60 * 1000).unref();

app.listen(PORT, () => {
  console.log(`\n  HD Video Grabber ready at http://localhost:${PORT}`);
  console.log(`  Engine: ${ytdlpVersion ? `yt-dlp ${ytdlpVersion}` : 'not found'}`);
  console.log(`  FFmpeg: ${ffmpegBin ? 'available' : 'missing (run npm run setup)'}`);
  const cookieLabel =
    {
      'not-set': 'not configured',
      loaded: 'loaded (hidden)',
      file: 'file (hidden)',
      invalid: 'invalid value ignored',
      error: 'could not load',
    }[COOKIES_STATUS] || 'not configured';
  console.log(`  Cookies: ${cookieLabel}`);
  console.log(`  Saves to: ${SAVE_DIR}\n`);
});
