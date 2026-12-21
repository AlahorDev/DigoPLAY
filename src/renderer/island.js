'use strict';

// "Ilha" do DigoPLAY: capa parada do vídeo + ondinhas que mexem só enquanto toca.
(() => {
  const pill = document.getElementById('pill');
  const cover = document.getElementById('cover');

  window.islandAPI.onState((status) => {
    pill.classList.toggle('playing', Boolean(status.isPlaying));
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
