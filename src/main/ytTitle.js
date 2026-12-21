'use strict';

const https = require('https');
const { app } = require('electron');

// Video title through YouTube's public oEmbed endpoint (no Data API, no key)
function fetchVideoTitle(videoId) {
  if (typeof videoId !== 'string' || !/^[\w-]{11}$/.test(videoId)) return Promise.resolve(null);
  const target = `https://www.youtube.com/watch?v=${videoId}`;
  return new Promise((resolve) => {
    const req = https.get(
      {
        hostname: 'www.youtube.com',
        path: `/oembed?format=json&url=${encodeURIComponent(target)}`,
        headers: { 'User-Agent': `DigoPLAY/${app.getVersion()}` },
        timeout: 8000,
      },
      (res) => {
        let body = '';
        res.on('data', (chunk) => { if (body.length < 50000) body += chunk; });
        res.on('end', () => {
          try {
            const title = res.statusCode === 200 ? JSON.parse(body).title : null;
            resolve(typeof title === 'string' ? title.slice(0, 200) : null);
          } catch {
            resolve(null);
          }
        });
      }
    );
    req.on('timeout', () => { req.destroy(); resolve(null); });
    req.on('error', () => resolve(null));
  });
}

module.exports = { fetchVideoTitle };
