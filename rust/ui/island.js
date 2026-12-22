'use strict';

// "Ilha" do DigoPLAY: capa parada do vídeo + ondinhas que mexem só enquanto toca.
(() => {
  const pill = document.getElementById('pill');
  const cover = document.getElementById('cover');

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

  // ---------- Waves following the music (Rust measures the PC sound) ----------
  const barEls = Array.from(bars.children);
  const n = barEls.length;
  let isPlaying = false;
  let level = new Array(n).fill(0.12);
  let peak = 0.3;
  let bassAvg = 0;
  let kick = 0;
  let lastBeat = 0;

  window.islandAPI.onSpectrum(({ bars: raw, bass }) => {
    if (!isPlaying) return;
    pill.classList.add('live');
    const now = performance.now();

    // Beat detector: bass jumps above its recent average = a hit
    bassAvg = bassAvg * 0.94 + bass * 0.06;
    if (bass > bassAvg * 1.18 && bass > 0.35 && now - lastBeat > 140) {
      kick = 1;
      lastBeat = now;
    } else {
      kick *= 0.86;
    }

    // Automatic gain: follows the loudest bar, slowly forgets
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
  });

  function stopWaves() {
    pill.classList.remove('live');
    level = new Array(n).fill(0.12);
    peak = 0.3;
    bassAvg = 0;
    kick = 0;
    barEls.forEach((b) => { b.style.transform = ''; });
  }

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

  window.islandAPI.onState((status) => {
    pill.classList.toggle('playing', Boolean(status.isPlaying));
    isPlaying = Boolean(status.isPlaying);
    if (!isPlaying) stopWaves();
    pill.title = status.title || 'DigoPLAY';
    const src = status.videoId ? `https://i.ytimg.com/vi/${status.videoId}/mqdefault.jpg` : 'logo.png';
    if (cover.getAttribute('src') !== src) {
      cover.classList.toggle('logo', !status.videoId);
      cover.src = src;
    }
  });
})();
