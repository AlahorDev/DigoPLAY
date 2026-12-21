'use strict';

// "Ilha" do DigoPLAY: capa parada do vídeo + ondinhas que mexem só enquanto toca.
(() => {
  const pill = document.getElementById('pill');
  const cover = document.getElementById('cover');

  window.islandAPI.onState((status) => {
    pill.classList.toggle('playing', Boolean(status.isPlaying));
    isPlaying = Boolean(status.isPlaying);
    syncAudio();
    pill.title = status.title || 'DigoPLAY';
    const src = status.videoId ? `https://i.ytimg.com/vi/${status.videoId}/mqdefault.jpg` : 'logo.png';
    if (cover.getAttribute('src') !== src) {
      cover.classList.toggle('logo', !status.videoId);
      cover.src = src;
    }
  });

  cover.addEventListener('error', () => {
    cover.classList.add('logo');
    cover.src = 'logo.png';
  });

  // Waves: enough bars to reach from the cover to the end of the pill
  const bars = document.getElementById('bars');
  for (let i = 0; i < 22; i += 1) {
    const bar = document.createElement('i');
    bar.style.animationDuration = `${(0.55 + Math.random() * 0.5).toFixed(2)}s`;
    bar.style.animationDelay = `-${(Math.random() * 0.8).toFixed(2)}s`;
    bars.appendChild(bar);
  }

  // ---------- Waves following the music (PC sound, Windows loopback) ----------
  const barEls = Array.from(bars.children);
  let isPlaying = false;
  let stream = null;
  let audioCtx = null;
  let analyser = null;
  let freq = null;
  let rafId = 0;
  let starting = false;
  let captureFailed = false;

  function draw() {
    rafId = requestAnimationFrame(draw);
    analyser.getByteFrequencyData(freq);
    const n = barEls.length;
    for (let i = 0; i < n; i += 1) {
      // spread the bars over the musical range (low to high), log-like
      const from = Math.floor(Math.pow(i / n, 1.6) * freq.length * 0.7);
      const to = Math.max(from + 1, Math.floor(Math.pow((i + 1) / n, 1.6) * freq.length * 0.7));
      let sum = 0;
      for (let k = from; k < to; k += 1) sum += freq[k];
      const level = sum / (to - from) / 255;
      barEls[i].style.transform = `scaleY(${Math.max(0.12, Math.min(1, level * 1.25)).toFixed(3)})`;
    }
  }

  async function startAudio() {
    if (stream || starting || captureFailed) return;
    starting = true;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({ audio: true, video: true });
      stream.getVideoTracks().forEach((t) => t.stop()); // only the sound is used
      if (!stream.getAudioTracks().length) throw new Error('no audio');
      audioCtx = new AudioContext();
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 128;
      analyser.smoothingTimeConstant = 0.75;
      freq = new Uint8Array(analyser.frequencyBinCount);
      audioCtx.createMediaStreamSource(stream).connect(analyser);
      pill.classList.add('live');
      if (!isPlaying || document.hidden) stopAudio();
      else draw();
    } catch {
      captureFailed = true; // keep the animated waves as a fallback
      stopAudio();
    } finally {
      starting = false;
    }
  }

  function stopAudio() {
    cancelAnimationFrame(rafId);
    rafId = 0;
    if (stream) stream.getTracks().forEach((t) => t.stop());
    stream = null;
    if (audioCtx) audioCtx.close().catch(() => {});
    audioCtx = null;
    analyser = null;
    pill.classList.remove('live');
    barEls.forEach((b) => { b.style.transform = ''; });
  }

  // Runs only while the music plays and the island is on screen; paused = stopped
  function syncAudio() {
    if (isPlaying && !document.hidden) startAudio();
    else stopAudio();
  }
  document.addEventListener('visibilitychange', syncAudio);

  const control = (id, command) => {
    document.getElementById(id).addEventListener('click', (event) => {
      event.stopPropagation();
      window.islandAPI.command(command);
    });
  };
  control('btn-prev', 'prev');
  control('btn-toggle', 'togglePlay');
  control('btn-next', 'next');
  pill.addEventListener('click', () => window.islandAPI.openPlayer());
})();
