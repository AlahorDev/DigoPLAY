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

  // Per-bar frequency ranges (log scale 40 Hz .. 12 kHz) + beat state
  let bands = [];
  let level = [];
  let peak = 0.3;
  let bassAvg = 0;
  let kick = 0;
  let lastBeat = 0;
  let bassBins = [1, 2];

  function buildBands() {
    const hzPerBin = audioCtx.sampleRate / analyser.fftSize;
    const n = barEls.length;
    const lo = 40;
    const hi = 12000;
    bands = [];
    for (let i = 0; i < n; i += 1) {
      const f0 = lo * Math.pow(hi / lo, i / n);
      const f1 = lo * Math.pow(hi / lo, (i + 1) / n);
      const from = Math.max(1, Math.floor(f0 / hzPerBin));
      const to = Math.max(from + 1, Math.ceil(f1 / hzPerBin));
      bands.push([from, to]);
    }
    bassBins = [Math.max(1, Math.floor(40 / hzPerBin)), Math.ceil(150 / hzPerBin)];
    level = new Array(n).fill(0.12);
    peak = 0.3;
    bassAvg = 0;
    kick = 0;
  }

  function avg(from, to) {
    let sum = 0;
    for (let k = from; k < to; k += 1) sum += freq[k];
    return sum / (to - from) / 255;
  }

  function draw(now) {
    rafId = requestAnimationFrame(draw);
    analyser.getByteFrequencyData(freq);

    // Beat detector: bass jumps above its recent average = a hit
    const bass = avg(bassBins[0], bassBins[1]);
    bassAvg = bassAvg * 0.94 + bass * 0.06;
    if (bass > bassAvg * 1.18 && bass > 0.35 && now - lastBeat > 140) {
      kick = 1;
      lastBeat = now;
    } else {
      kick *= 0.86;
    }

    // Automatic gain: follows the loudest bar, slowly forgets
    const raw = bands.map(([from, to]) => avg(from, to));
    peak = Math.max(peak * 0.996, Math.max(...raw), 0.2);

    const n = barEls.length;
    for (let i = 0; i < n; i += 1) {
      const norm = Math.pow(raw[i] / peak, 1.8); // more contrast between hit and rest
      const bassWeight = 1 - i / n; // the hit pushes the left (bass) side more
      const target = Math.min(1, norm * 0.85 + kick * (0.2 + 0.35 * bassWeight));
      // up instantly, down slowly
      level[i] = target > level[i] ? target : Math.max(target, level[i] - 0.045);
      barEls[i].style.transform = `scaleY(${Math.max(0.1, level[i]).toFixed(3)})`;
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
      analyser.fftSize = 2048; // fine enough to separate the kick drum
      analyser.smoothingTimeConstant = 0.2; // little smoothing: keeps the punch
      analyser.minDecibels = -85;
      analyser.maxDecibels = -22;
      freq = new Uint8Array(analyser.frequencyBinCount);
      buildBands();
      audioCtx.createMediaStreamSource(stream).connect(analyser);
      pill.classList.add('live');
      if (!isPlaying || document.hidden) stopAudio();
      else rafId = requestAnimationFrame(draw);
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
