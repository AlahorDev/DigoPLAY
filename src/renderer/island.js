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

  document.getElementById('btn-toggle').addEventListener('click', (event) => {
    event.stopPropagation();
    window.islandAPI.togglePlay();
  });
  pill.addEventListener('click', () => window.islandAPI.openPlayer());
})();
