'use strict';

// Floating "Tocar agora / Adicionar à lista" chooser shown over the search window.
(() => {
  const data = window.chooserAPI.getData();
  document.getElementById('title').textContent = data.title || 'Vídeo selecionado';
  document.getElementById('detail').textContent = data.detail || '';

  const actions = document.getElementById('actions');
  (data.choices || []).forEach((choice) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `choice ${choice.style || ''}`;
    btn.textContent = choice.label;
    btn.addEventListener('click', () => window.chooserAPI.choose(choice.action));
    actions.appendChild(btn);
    if (choice.default) setTimeout(() => btn.focus(), 30);
  });

  document.getElementById('btn-close').addEventListener('click', () => window.chooserAPI.choose('cancel'));
  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') window.chooserAPI.choose('cancel');
  });
})();
