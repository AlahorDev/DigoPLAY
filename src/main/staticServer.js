'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

const AUDIO_MIME_TYPES = {
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.flac': 'audio/flac',
  '.aac': 'audio/aac',
  '.webm': 'audio/webm',
  '.opus': 'audio/opus',
};

const CSP_HEADER = [
  "default-src 'self'",
  "script-src 'self' https://www.youtube.com https://s.ytimg.com",
  "style-src 'self' 'unsafe-inline'",
  "frame-src https://www.youtube.com https://www.youtube-nocookie.com",
  "img-src 'self' data: https://i.ytimg.com https://*.ytimg.com",
  "media-src 'self'",
  "connect-src 'self' https://www.youtube.com",
].join('; ');

/**
 * Starts a minimal loopback-only HTTP server for local renderer static assets
 * and user-selected local audio files (strictly via an in-memory allowlist).
 *
 * @param {string} rootDir
 */
function startStaticServer(rootDir) {
  const resolvedRoot = path.resolve(rootDir);
  const localTracks = new Map(); // id -> { filePath, mime }

  function setLocalTracks(filePaths) {
    localTracks.clear();
    const list = [];
    let idx = 0;
    for (const filePath of filePaths) {
      const ext = path.extname(filePath).toLowerCase();
      const mime = AUDIO_MIME_TYPES[ext];
      if (!mime) continue;
      const id = String(idx++);
      localTracks.set(id, { filePath, mime });
      list.push({
        id,
        title: path.basename(filePath, ext),
        url: `/local-audio/${id}`,
      });
    }
    return list;
  }

  function serveLocalAudio(req, res, trackId) {
    const entry = localTracks.get(trackId);
    if (!entry) {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }

    fs.stat(entry.filePath, (err, stat) => {
      if (err || !stat.isFile()) {
        res.writeHead(404);
        res.end('Not Found');
        return;
      }

      const fileSize = stat.size;
      const range = req.headers.range;

      if (range) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
        if (!match) {
          res.writeHead(416, { 'Content-Range': `bytes */${fileSize}` });
          res.end();
          return;
        }
        const start = match[1] ? parseInt(match[1], 10) : 0;
        const end = match[2] ? parseInt(match[2], 10) : fileSize - 1;
        if (start >= fileSize || end >= fileSize || start > end) {
          res.writeHead(416, { 'Content-Range': `bytes */${fileSize}` });
          res.end();
          return;
        }
        const chunkSize = end - start + 1;
        res.writeHead(206, {
          'Content-Range': `bytes ${start}-${end}/${fileSize}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': chunkSize,
          'Content-Type': entry.mime,
          'Cache-Control': 'no-store',
        });
        if (req.method === 'HEAD') {
          res.end();
          return;
        }
        fs.createReadStream(entry.filePath, { start, end }).pipe(res);
      } else {
        res.writeHead(200, {
          'Accept-Ranges': 'bytes',
          'Content-Length': fileSize,
          'Content-Type': entry.mime,
          'Cache-Control': 'no-store',
        });
        if (req.method === 'HEAD') {
          res.end();
          return;
        }
        fs.createReadStream(entry.filePath).pipe(res);
      }
    });
  }

  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405);
        res.end('Method Not Allowed');
        return;
      }

      const rawPath = (req.url || '/').split('?')[0];

      if (rawPath.startsWith('/local-audio/')) {
        const trackId = rawPath.slice('/local-audio/'.length);
        if (/^\d+$/.test(trackId)) {
          serveLocalAudio(req, res, trackId);
          return;
        }
        res.writeHead(404);
        res.end('Not Found');
        return;
      }

      const requested = rawPath === '/' ? 'index.html' : rawPath.replace(/^\/+/, '');
      const fullPath = path.resolve(resolvedRoot, requested);

      // Strict path-traversal protection
      if (!fullPath.startsWith(resolvedRoot + path.sep) && fullPath !== resolvedRoot) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }

      const ext = path.extname(fullPath).toLowerCase();
      const contentType = MIME_TYPES[ext];
      if (!contentType) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }

      fs.readFile(fullPath, (err, data) => {
        if (err) {
          res.writeHead(404);
          res.end('Not Found');
          return;
        }

        res.writeHead(200, {
          'Content-Type': contentType,
          'Cache-Control': 'no-store',
          'Referrer-Policy': 'strict-origin-when-cross-origin',
          'Content-Security-Policy': CSP_HEADER,
          'X-Content-Type-Options': 'nosniff',
        });
        res.end(req.method === 'HEAD' ? undefined : data);
      });
    });

    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      resolve({
        server,
        url: `http://localhost:${address.port}`,
        setLocalTracks,
      });
    });
  });
}

module.exports = { startStaticServer, AUDIO_MIME_TYPES };
