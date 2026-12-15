# Platform compatibility audit — HD Video Grabber

**Date:** 16 December 2026
**App version audited:** commit `568a137` (local build, yt-dlp `2026.10.26`, FFmpeg bundled)
**Cross-check build:** yt-dlp `2026.12.12`
**Environment:** Windows 11, home broadband (not the Railway server). YouTube anti-bot checks were active during part of the run; the app's retry chain was used as designed.

---

## 1. Answer first: who really offers 2K (1440p)?

| Platform | 720p | 1080p | 1440p (2K) | Practical maximum | Depends on upload? |
|---|---|---|---|---|---|
| **YouTube** | Yes | Yes (H.264) | **Yes** — VP9/AV1 only | Up to 4320p (8K) when uploaded | Yes |
| **Instagram** | Yes | Yes, up to 1080×1920 (Reels) | **No** | 1080×1920 | Yes |
| **TikTok** | Yes | Yes, up to 1080×1920 | **No** | 1080×1920 | Yes |
| **Snapchat Spotlight** | No true 720p ladder | 1080×1920 spec, often 540×960 | **No** | 1080×1920 (single rendition) | Yes |

**Only YouTube genuinely provides 1440p.** Instagram, TikTok and Snapchat cap at 1080×1920 for vertical content, and their real-world output is often lower (720×1280 or 540×960).

Two important qualifiers:

- **YouTube's 1440p and above are never H.264.** Every 1440p/2160p stream measured was VP9 or AV1 (`vp09`, `vp09.2`, `av01`). H.264 (`avc1`) tops out at 1080p. So any true 2K download must be re-encoded to H.264/AAC for universal playback — which the app already does, but only if it actually selects the 1440p stream (currently it does not — see §5, bug 1).
- **"2K" for vertical video is meaningless above 1440×2560**, and none of the three social platforms offer that.

---

## 2. Methodology

1. **Format inspection** — `yt-dlp -J` on public links for each platform, recording every available height, codec, container and audio stream. No assumptions from titles: several videos labelled "2K" were tested and were 1080p or lower.
2. **End-to-end app tests** — jobs submitted through the running app API (`POST /api/jobs`) at `best`, `q2k`, `q1080`, `q720` and `audio`, then every output file was inspected with FFmpeg (`-i`) for container, codecs, resolution, audio presence and duration.
3. **Platform capability proof** — where the app under-delivered, the same URL was downloaded directly with yt-dlp using an explicit format selector to confirm what the platform is willing to serve.
4. **Extractor source review** — yt-dlp's `instagram.py`, `tiktok.py`, `snapchat.py` were read to confirm the ceilings and the reasons for failures.
5. **Public documentation** — YouTube Help "Video resolution & aspect ratios" (recommended 4320p/2160p/1440p/1080p).

Test material was public and short-form where possible. Downloads were permitted by each site's public availability; this audit does not test private, age-gated, DRM or login-only content.

---

## 3. YouTube

### 3.1 Resolution availability

| Video | Height ladder observed | 1440p codecs | 2160p codecs |
|---|---|---|---|
| `2PuFyjAs7JA` — "4K 2K 1080p 720p 480p video resolution test" (11 s) | 144, 240, 360, 480, 608, 720, 1080, **1440, 2160** | `vp09/mp4`, `vp9/webm`, `av01/mp4` | `vp09/mp4`, `vp9/webm`, `av01/mp4` |
| `jNQXAC9IVRw` — "Me at the zoo" (19 s) | 144, 240 only | — | — |
| `Big Buck Bunny 4K` (10:35) | up to 2160 | VP9/AV1 | VP9/AV1 |

- 1440p exists **only** in VP9 or AV1. There is no 1440p `avc1` stream on YouTube.
- H.264 stops at 1080p; 720p and 1080p exist in both H.264 and VP9/AV1.
- YouTube's own documentation recommends 1440p (2560×1440, "2k"), 2160p (4K) and 4320p (8K) uploads — the ladder is built from the uploaded master, so a 240p upload can never exceed 240p.
- YouTube transcodes every upload into its own ladder; you never get the original file.

### 3.2 End-to-end app results

| Requested | Output | Codecs | Size | Duration | Verdict |
|---|---|---|---|---|---|
| `best` | **1920×1080** | H.264 + AAC | 2.36 MB | 11.05 s | ❌ 2160p source, 1080p delivered |
| `q2k` | **1920×1080** | H.264 + AAC | 2.36 MB | 11.05 s | ❌ 1440p source existed, 1080p delivered |
| `q1080` | 1920×1080 | H.264 + AAC | 2.36 MB | 11.05 s | ✅ exact |
| `q720` | 1280×720 | H.264 + AAC | 0.85 MB | 11.05 s | ✅ exact |
| `audio` | MP3 | MP3 | 0.12 MB | 19.01 s | ✅ exact |

Direct platform proof (bypassing the app selector):

```
yt-dlp -f "bestvideo[height=1440]+bestaudio" ...
→ 2560×1440 AV1 + AAC, 11.05 s, 2.78 MB, merged MP4
```

So YouTube *does* serve 2K to yt-dlp; the app's own selector is what limits it to 1080p.

### 3.3 Reliability

- YouTube served `Sign in to confirm you're not a bot` for some videos on this network during the audit (including a 4K test clip). The app's retry chain recovered by switching to the `tv_embedded` client.
- This confirms the retry logic added in `568a137` is required, and that YouTube bot checks are driven by request reputation, not by the link.

---

## 4. Instagram

### 4.1 Resolution availability

| Post | Heights observed | Max |
|---|---|---|
| `Chunk8-jurw` (reel) | 840, 1280 | 720×1280 |
| `Cop84x6u7CP` (reel) | 854 → 1280 on a later fetch | 720×1280 |
| `CDUMkliABpa` (reel) | 426, 572, 896, 1280 | 720×1280 |
| `DMkPXnvSlgU` (reel) | 1280 | 720×1280 |
| `Dg979zXA4u9` (reel) | 1280 | 720×1280 |
| `Dg99r_KC7_N` (reel) | 960, 1280 | 720×1280 |
| `Dg92B2Tz4QF` (reel) | 640 | 360×640 |
| `DSdYE_pEm8i` (reel) | 540 | 540×960 |
| `BQ0eAlwhDrw`, `CWqAgUZgCku` | extraction failed (dead / login-gated) | — |

- **No 1440p anywhere.** Instagram's ceiling is 1080×1920 for Reels, and that only for reels uploaded in HD.
- In this sample every reel topped out at **720×1280** or lower. Instagram re-encodes aggressively: uploads are transcoded to H.264/VP9 at capped bitrates, and the manifest only exposes the ladder Instagram generated.
- Instagram formats frequently carry **no height metadata** in yt-dlp (`dash-…v` entries), which makes height-based filters unreliable.

### 4.2 End-to-end app results

| Requested | Post | Output | Codecs | Size |
|---|---|---|---|---|
| `q1080` | `Cop84x6u7CP` | 480×854 | H.264 + HE-AAC | 1.31 MB |
| `q720` | `Cop84x6u7CP` | 720×1280 | H.264 + AAC | 2.42 MB |
| `q2k` | `CDUMkliABpa` | 720×1280 | H.264 + AAC | 3.26 MB |
| `q2k` | `DMkPXnvSlgU` | 720×1280 | H.264 + AAC | 8.58 MB |
| `q1080` | `DMkPXnvSlgU` | 720×1280 | H.264 + AAC | 8.58 MB |
| `q720` | `DMkPXnvSlgU` | 720×1280 | H.264 + AAC | 8.58 MB |
| `audio` | `DMkPXnvSlgU` | MP3 | MP3 | 0.50 MB |
| `q2k` | `Chunk8-jurw` (silent) | 720×1280, **no audio** (source is silent) | H.264 | 0.32 MB |
| `q1080` | `Chunk8-jurw` (silent) | **472×840**, no audio | H.264 | 0.06 MB |

- Every delivered file merged correctly and played with picture + sound where the source had audio.
- `q2k`, `q1080` and `q720` produced **identical files** on `DMkPXnvSlgU` because the height filter cannot see Instagram's formats — the app silently falls back to "best available". No upscaling and no fake 2K, but the quality buttons are not honoured on Instagram.
- Silent reels expose a selection bug: `q1080` delivered 472×840 while `q2k` delivered the full 720×1280 of the same 5-second clip (§5, bug 2).

---

## 5. TikTok

### 5.1 Resolution availability

yt-dlp's TikTok extractor defines a fixed quality ladder:

```python
QUALITIES = ('360p', '540p', '720p', '1080p')
```

TikTok's video URLs follow `…_avc1_1080p_…` / `…_bytevc1_720p_…` patterns; the extractor maps anything at or above 1080p to the 1080p slot. There is **no 1440p gear** in the public API used by yt-dlp.

- TikTok re-encodes every upload; playback tops out at **1080×1920**.
- Some creators upload 2K/4K masters, but TikTok's delivery ladder does not expose a >1080p rendition to yt-dlp.

### 5.2 End-to-end app results

| Video | Output | Codecs | Size | Duration |
|---|---|---|---|---|
| `@hankgreen1/7047596209028074758` | 576×1024 | H.264 + AAC | 5.06 MB | 21.29 s |
| `@pokemonlife22/7059698374567611694` | 576×1024 | H.264 + AAC | 0.66 MB | 5.87 s |
| `@barudakhb_/6984138651336838402` | 540×960 | H.264 + AAC | 2.20 MB | 18.67 s |
| `@tatemcrae`, `@hara_yoimiya`, `@moxypatch`, `@denidil6` | — | — | — | failed: `403` / "IP address is blocked" |

- Downloads and merges are correct when TikTok allows the request.
- TikTok blocks this network intermittently; the app's 7-attempt retry chain recovered 1 of 4 blocked jobs, and the rest failed with the network-block message. This is an IP/rate issue, not a codec or merge issue.
- No 1440p sample is obtainable because TikTok does not expose it.

---

## 6. Snapchat Spotlight

### 6.1 Resolution availability

- Snapchat publishes a **single rendition** per Spotlight (one `contentUrl` in the page's schema.org JSON-LD). There is no quality ladder to choose from.
- Sampled public Spotlights (4/4): **540×960**. Snapchat's creative spec allows 1080×1920; the CDN serves what it generated, commonly 540×960 or 720×1280.
- No 720p/1080p/1440p menu exists — you get the one file Snapchat serves.

### 6.2 Functional status

| Attempt | Tool | Result |
|---|---|---|
| 5 public Spotlight URLs | yt-dlp `2026.10.26` | `Unable to extract next.js data` |
| 2 of those URLs | yt-dlp `2026.12.12` (latest) | same failure / `HTTP 400` |
| 1 URL through the app | app `568a137` | "The site blocked metadata extraction" |

The page itself loads (HTTP 200, 281 KB, 175 CDN references, valid JSON-LD with `contentUrl`, `width`, `height`), but the `__NEXT_DATA__` script the extractor depends on is gone — Snapchat moved to React Server Components. **Snapchat downloads currently fail 100% of the time**, on both tested yt-dlp versions.

---

## 7. Cross-platform summary

### Resolution

| | 720p | 1080p | 1440p | 2160p | Max | Upload-dependent | Compression |
|---|---|---|---|---|---|---|---|
| YouTube | ✅ | ✅ | ✅* | ✅* | 8K | Yes | Full ladder re-encode |
| Instagram | ✅ | ✅ (HD reels) | ❌ | ❌ | 1080×1920 | Yes | Aggressive, caps 1080p |
| TikTok | ✅ | ✅ | ❌ | ❌ | 1080×1920 | Yes | Full re-encode, caps 1080p |
| Snapchat | ⚠️ | ⚠️ | ❌ | ❌ | 1080×1920 spec / 540×960 typical | Yes | Single rendition |

\* VP9/AV1 only; requires re-encode to H.264 for universal playback.

### Functionality

| Check | YouTube | Instagram | TikTok | Snapchat |
|---|---|---|---|---|
| Video downloads | ✅ | ✅ | ✅ (when not IP-blocked) | ❌ |
| Audio downloads | ✅ | ✅ | ✅ | ❌ |
| Audio + video merge | ✅ | ✅ | ✅ | — |
| Playable MP4 (H.264/AAC) | ✅ | ✅ | ✅ | — |
| Requested quality honoured | ⚠️ 1080p ceiling on `best`/`q2k` | ⚠️ caps ignored, best available returned | ✅ within 1080p | — |
| Empty / corrupt files | None | None | None | — |
| Unexpected audio-only / video-only | None | Video-only only for silent reels (correct) | None | — |

---

## 8. Bugs found in HD Video Grabber (with fixes)

1. **YouTube 2K/4K is unreachable from the app (high priority).**
   `FORMATS` begins every quality tier with `bestvideo[ext=mp4][vcodec^=avc1]`. Because YouTube's H.264 ladder ends at 1080p, that first alternative always matches a 1080p stream and the 1440p/2160p VP9/AV1 branches are never evaluated. `best` and `q2k` therefore always return 1080p.
   *Fix:* stop using `[vcodec^=avc1]` as the first branch for `best`/`q2k`; select the highest resolution first and let the existing `ensurePlayable()` transcode VP9/AV1 to H.264. yt-dlp's `-S "res:1440,vcodec:h264"` sort expresses exactly this intent.

2. **Portrait videos are filtered by their long side (high priority).**
   `[height<=1080]` excludes 720×1280 and 1080×1920 Reels/Shorts, because their height is 1280/1920. Measured effect: `q1080` produced 472×840 on a silent Instagram reel where `q2k` produced 720×1280.
   *Fix:* cap on the short side (`-S res:1080`) or select with both `width` and `height` conditions.

3. **Quality buttons are not honoured on Instagram.**
   Instagram's DASH entries often have no `height`, so every `[height<=…]` filter fails and the selector lands on `/best`. `q720`, `q1080` and `q2k` returned byte-identical files. Resolution truly available is delivered (good), but the UI implies a choice that does not exist.
   *Fix:* same as bug 2 (short-side sorting); optionally label Instagram/TikTok limits in the UI.

4. **Snapchat support is broken (high priority).**
   yt-dlp's `SnapchatSpotlightIE` still expects `__NEXT_DATA__`; Snapchat no longer emits it. Every Snapchat job fails.
   *Fix:* short-term, parse the schema.org JSON-LD (`contentUrl`, `width`, `height`) that the page still contains, or pin a patched extractor; long-term, wait for/write an upstream fix.

5. **YouTube anti-bot blocks are environment-dependent.**
   The retry chain works (tv_embedded saved several jobs), but bot checks still hit intermittently. Optional `YTDLP_COOKIES` support is already implemented; setting it on Railway makes YouTube reliable.

6. **TikTok IP blocks are network-dependent.**
   Several TikTok links returned `Your IP address is blocked from accessing this post`; others succeeded from the same machine minutes later. Nothing in the app can fix an IP-level block, but the retry chain helps and the error message is accurate.

---

## 9. Bottom line

- **2K (1440p) is a YouTube-only capability**, and only for videos uploaded at 1440p or higher. It arrives as VP9/AV1 and needs re-encoding to H.264 — which the app already supports but currently never triggers because of bug 1.
- **Instagram and TikTok are 1080p platforms**, usually 720p in practice. No configuration or library upgrade will produce 2K from them.
- **Snapchat is 540×960–1080×1920 and currently undownloadable** until its extractor is repaired.
- All four platforms re-encode uploads; the "best quality" is always the platform's own rendition, never the creator's master.
