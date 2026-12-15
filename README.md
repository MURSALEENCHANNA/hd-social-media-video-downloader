# HD Video Grabber

A small local web app that downloads public videos from **YouTube, Instagram, TikTok and Snapchat Spotlight** in the best quality available — including **2K / 1440p** when the source offers it.

It runs entirely on your machine: a browser UI plus a tiny Node backend that uses `yt-dlp` to read the video metadata and FFmpeg to merge HD video/audio streams into a single MP4.

> Use this only for content you own or have permission to save. Respect copyright and each platform's terms of service. Private, login-gated, age-restricted and DRM-protected videos are not supported.

## Requirements

- Node.js 18+ (Node 20+ recommended)
- Internet access for the first setup and for downloading videos

## Setup

From this folder:

```bash
npm install
npm run setup   # downloads the yt-dlp and FFmpeg helper binaries
npm start
```

Then open **http://localhost:3000**.

During development you can use `npm run dev`, which restarts the server when `server.js` changes.

## Use

1. Pick the platform (the app also detects it from the pasted link).
2. Paste a single-video link and click **Get video**.
3. Choose **Best**, **2K (1440p)**, **Full HD (1080p)**, **HD (720p)** or **Audio (MP3)**. **Full HD (1080p) is selected by default.**
   - Options the source does not offer are disabled. If you pick a quality higher than the source, the app saves the highest available version instead.
   - If YouTube blocks a stream with `403 Forbidden`, the app automatically retries with several player clients and a single-stream fallback before reporting an error.
4. Click **Download** and wait for the progress bar. The finished file is placed in your Downloads folder automatically; use **Open folder** to see it. A **Save via browser** button is there if you want a second browser download.

### Supported links

| Platform | Works with | Notes |
| --- | --- | --- |
| YouTube | `youtube.com/watch?v=…`, `youtu.be/…` | 2K/4K where the source provides it. Playlists and channels are not supported. |
| Instagram | public post, reel and TV links | Private accounts and stories need login and are not supported. |
| TikTok | video links, including `vm.tiktok.com` short links | Watermark-free where the platform provides a clean stream. |
| Snapchat | public **Spotlight** links (`spotlight.snapchat.com/…`) | Private snaps and stories cannot be fetched. |

The app deliberately accepts only these domains and only single videos. Anything else returns a clear error.

## How it works

- `GET /api/health` — engine status.
- `GET /api/info?url=…` — title, thumbnail, duration and which qualities exist.
- `POST /api/jobs` with `{ "url", "quality", "title" }` — starts a download job.
- `GET /api/jobs/:id` — progress, speed and ETA.
- `GET /api/jobs/:id/file` — streams the finished file as a download.

When a download finishes, the MP3/MP4 is copied straight into your Windows **Downloads** folder (`C:\Users\<you>\Downloads`) with a clean filename, so it appears there like any other downloaded file. The UI shows the exact path and has an **Open folder** button that selects the file in Explorer. The temporary working copy is removed after one hour.

To use a different folder, set `DOWNLOAD_DIR` before starting the server, for example in PowerShell:

```powershell
$env:DOWNLOAD_DIR = "D:\My Videos"
npm start
```

At most three downloads run at once, with a light per-IP request throttle. The API allows cross-origin calls so the Android app can talk to the server.

## Android app (APK)

`HD-Video-Grabber.apk` in this folder is an Android wrapper around the same UI. On first launch it asks for the address of the download server, for example `http://192.168.1.5:3000` when the server runs on your PC and the phone is on the same Wi‑Fi. The URL is remembered for later launches.

**Important:** the APK is only the front end. Video downloading still happens on the Node server (yt-dlp + FFmpeg cannot run inside a normal Android app). Friends who install the APK must be able to reach a running server:

- Same Wi‑Fi: use your PC's LAN IP, e.g. `http://192.168.1.5:3000`. Find it with `ipconfig` (look for **IPv4 Address** under your Wi‑Fi adapter) and allow port 3000 through Windows Firewall.
- Anywhere on the internet: host `server.js` on a VPS/cloud service and give friends that public URL. The APK does not include a server.

Videos finish on the server, then the app opens the file URL in the phone's browser so it lands in the phone's Downloads folder. The UI, quality options and layout are unchanged apart from the first-launch server prompt.

To rebuild the APK after changing web files, update `apk-builder\www\` and run:

```powershell
.\build-apk.ps1
```

## Troubleshooting

- **"FFmpeg missing" in the status pill** — run `npm run setup`, then restart the server.
- **"The site blocked metadata extraction"** — sites occasionally rate-limit; wait a minute and retry.
- **"YouTube is temporarily asking this server to prove it is not a bot"** — YouTube flags shared datacenter IPs (Railway, Render, Fly). The server already retries with several player clients; if it keeps happening, give it a `cookies.txt` from a throwaway Google account and set `YTDLP_COOKIES` to the file path (or to the cookie text itself, or its base64 form). This is the reliable fix for hosted deployments.
- **"This video needs sign-in or is private"** — genuinely private, age-gated or members-only video. Public links only.
- **YouTube links fail after a while** — run `npm run setup` again to refresh the bundled `yt-dlp` binary.
- **Port already in use** — start with another port, e.g. `PORT=4000 npm start` (on Windows PowerShell: `$env:PORT=4000; npm start`).

## Project files

```text
video-downloader/
  server.js          API, validation, download jobs, cleanup
  setup.js           helper-binary downloader
  public/
    index.html       UI markup
    styles.css       styling
    app.js           UI logic and progress polling
```
