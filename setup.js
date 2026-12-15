import { helpers } from 'ytdlp-nodejs';

/**
 * Downloads the two helper binaries the app needs.
 * yt-dlp reads the site metadata and media URLs; FFmpeg merges the
 * separate HD/2K video + audio streams into one MP4 file.
 */
console.log('Checking download engine...\n');

const ytdlpPath = await helpers.downloadYtDlp();
console.log(`yt-dlp:  ${ytdlpPath}`);

const ffmpegPath = await helpers.downloadFFmpeg();
console.log(`FFmpeg:  ${ffmpegPath || 'not available'}`);

console.log('\nSetup complete. Start the app with: npm start');
