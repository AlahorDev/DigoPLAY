'use strict';

(() => {
  const ALLOWED_HOSTS = new Set([
    'youtube.com',
    'www.youtube.com',
    'm.youtube.com',
    'music.youtube.com',
    'youtu.be',
  ]);
  const VIDEO_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/;
  const PLAYLIST_ID_REGEX = /^[a-zA-Z0-9_-]{10,128}$/;

  // DOM references
  const liveEq = document.getElementById('live-eq');
  const btnUpdate = document.getElementById('btn-update');
  const btnPin = document.getElementById('btn-pin');
  const iconUnlocked = document.getElementById('icon-unlocked');
  const iconLocked = document.getElementById('icon-locked');
  const btnHide = document.getElementById('btn-hide');
  const urlInput = document.getElementById('url-input');
  const btnSearch = document.getElementById('btn-search');
  const btnLocalFolder = document.getElementById('btn-local-folder');
  const btnEmptySearch = document.getElementById('btn-empty-search');
  const btnEmptyFolder = document.getElementById('btn-empty-folder');
  const localAudio = document.getElementById('local-audio');
  const localStage = document.getElementById('local-stage');
  const localFolderBadgeEl = document.getElementById('local-folder-badge');
  const btnChangeFolder = document.getElementById('btn-change-folder');
  const btnCloseFolder = document.getElementById('btn-close-folder');
  const localTrackListEl = document.getElementById('local-track-list');
  const playerEmpty = document.getElementById('player-empty');
  const trackTitleEl = document.getElementById('track-title');
  const statusBadgeEl = document.getElementById('status-badge');
  const timeCurrentEl = document.getElementById('time-current');
  const timeDurationEl = document.getElementById('time-duration');
  const progressSlider = document.getElementById('progress-slider');
  const feedbackEl = document.getElementById('feedback-msg');
  const btnPrev = document.getElementById('btn-prev');
  const btnPlayPause = document.getElementById('btn-play-pause');
  const iconPlay = document.getElementById('icon-play');
  const iconPause = document.getElementById('icon-pause');
  const btnNext = document.getElementById('btn-next');
  const btnMute = document.getElementById('btn-mute');
  const iconVolOn = document.getElementById('icon-vol-on');
  const iconVolOff = document.getElementById('icon-vol-off');
  const volumeSlider = document.getElementById('volume-slider');
  const volumeLabel = document.getElementById('volume-label');

  // App state
  let state = {
    volume: 80,
    muted: false,
    mode: 'queue', // 'queue' | 'playlist' | 'local'
    queue: [],
    currentIndex: 0,
    playlistId: null,
    playlistIndex: 0,
    localFolder: null,
    localIndex: 0,
  };

  let localTracks = [];
  let localFolderName = '';

  let ytPlayer = null;
  let playerReady = false;
  let isPlaying = false;
  let isPinned = false;
  let currentTitle = 'Nenhuma música tocando';
  let feedbackTimer = null;
  let saveTimer = null;
  let progressTimer = null;
  let isSeeking = false;

  function formatTime(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
    const total = Math.floor(seconds);
    const hrs = Math.floor(total / 3600);
    const mins = Math.floor((total % 3600) / 60);
    const secs = total % 60;
    const padSecs = String(secs).padStart(2, '0');
    if (hrs > 0) {
      return `${hrs}:${String(mins).padStart(2, '0')}:${padSecs}`;
    }
    return `${mins}:${padSecs}`;
  }

  function paintRangeFill(inputEl, pct) {
    const clamped = Math.max(0, Math.min(100, pct));
    inputEl.style.background = `linear-gradient(to right, var(--accent) 0%, var(--accent) ${clamped}%, rgba(255, 255, 255, 0.14) ${clamped}%, rgba(255, 255, 255, 0.14) 100%)`;
  }

  function syncProgressUI() {
    if (!hasActiveMedia()) {
      timeCurrentEl.textContent = '0:00';
      timeDurationEl.textContent = '0:00';
      progressSlider.value = '0';
      progressSlider.disabled = true;
      paintRangeFill(progressSlider, 0);
      return;
    }

    let duration = 0;
    let current = 0;

    if (state.mode === 'local') {
      duration = Number.isFinite(localAudio.duration) ? localAudio.duration : 0;
      current = Number.isFinite(localAudio.currentTime) ? localAudio.currentTime : 0;
    } else if (playerReady && ytPlayer) {
      duration = typeof ytPlayer.getDuration === 'function' ? ytPlayer.getDuration() : 0;
      current = typeof ytPlayer.getCurrentTime === 'function' ? ytPlayer.getCurrentTime() : 0;
    }

    if (duration > 0) {
      progressSlider.disabled = false;
      timeDurationEl.textContent = formatTime(duration);
      if (!isSeeking) {
        const pct = (current / duration) * 100;
        progressSlider.value = String(pct);
        timeCurrentEl.textContent = formatTime(current);
        paintRangeFill(progressSlider, pct);
      }
    } else {
      progressSlider.disabled = true;
      timeCurrentEl.textContent = '0:00';
      timeDurationEl.textContent = '0:00';
      paintRangeFill(progressSlider, 0);
    }
  }

  function startProgressPolling() {
    if (progressTimer) return;
    syncProgressUI();
    progressTimer = setInterval(syncProgressUI, 500);
  }

  function stopProgressPolling() {
    if (progressTimer) {
      clearInterval(progressTimer);
      progressTimer = null;
    }
  }

  function showFeedback(message, durationMs = 3500) {
    feedbackEl.textContent = message || '';
    if (feedbackTimer) clearTimeout(feedbackTimer);
    if (message && durationMs > 0) {
      feedbackTimer = setTimeout(() => {
        feedbackEl.textContent = '';
      }, durationMs);
    }
  }

  function scheduleSave() {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      window.miniPlayerAPI.saveState({
        volume: state.volume,
        muted: state.muted,
        mode: state.mode,
        queue: state.queue,
        currentIndex: state.currentIndex,
        playlistId: state.playlistId,
        playlistIndex: state.playlistIndex,
        localFolder: state.localFolder,
        localIndex: state.localIndex,
      });
    }, 150);
  }

  function parseYouTubeUrl(rawInput) {
    if (typeof rawInput !== 'string') return null;
    const trimmed = rawInput.trim();
    if (!trimmed) return null;

    let url;
    try {
      const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
      url = new URL(withProtocol);
    } catch {
      return null;
    }

    const host = url.hostname.toLowerCase();
    if (!ALLOWED_HOSTS.has(host)) return null;

    let videoId = null;
    let playlistId = null;

    const listParam = url.searchParams.get('list');
    if (listParam && PLAYLIST_ID_REGEX.test(listParam)) {
      playlistId = listParam;
    }

    if (host === 'youtu.be') {
      const segment = url.pathname.split('/').filter(Boolean)[0];
      if (segment && VIDEO_ID_REGEX.test(segment)) {
        videoId = segment;
      }
    } else if (url.pathname === '/watch') {
      const v = url.searchParams.get('v');
      if (v && VIDEO_ID_REGEX.test(v)) videoId = v;
    } else if (
      url.pathname.startsWith('/shorts/') ||
      url.pathname.startsWith('/embed/') ||
      url.pathname.startsWith('/live/')
    ) {
      const parts = url.pathname.split('/').filter(Boolean);
      if (parts[1] && VIDEO_ID_REGEX.test(parts[1])) videoId = parts[1];
    }

    if (playlistId && (url.pathname === '/playlist' || videoId)) {
      return { type: 'playlist', playlistId, videoId: videoId || null };
    }
    if (videoId) {
      return { type: 'video', videoId };
    }
    if (playlistId) {
      return { type: 'playlist', playlistId, videoId: null };
    }
    return null;
  }

  // Video on screen (for the island's cover); null for local music
  function currentVideoId() {
    if (state.mode === 'local') return null;
    try {
      const data = playerReady && ytPlayer && ytPlayer.getVideoData ? ytPlayer.getVideoData() : null;
      if (data && data.video_id) return data.video_id;
    } catch {
      // ignore
    }
    if (state.mode === 'single') return state.singleVideoId || null;
    if (state.mode === 'queue' && state.queue[state.currentIndex]) return state.queue[state.currentIndex].videoId;
    return null;
  }

  function updatePlayButtonUI() {
    const active = hasActiveMedia();
    btnPrev.disabled = !active;
    btnNext.disabled = !active;

    if (isPlaying) {
      iconPlay.classList.add('hidden');
      iconPause.classList.remove('hidden');
      statusBadgeEl.textContent = 'Tocando';
      statusBadgeEl.classList.add('playing');
      liveEq.classList.remove('hidden');
      startProgressPolling();
    } else {
      iconPlay.classList.remove('hidden');
      iconPause.classList.add('hidden');
      statusBadgeEl.textContent = active ? 'Pausado' : 'Parado';
      statusBadgeEl.classList.remove('playing');
      liveEq.classList.add('hidden');
      stopProgressPolling();
      syncProgressUI();
    }
    window.miniPlayerAPI.reportStatus({
      title: currentTitle,
      isPlaying,
      videoId: currentVideoId(),
    });
  }

  function updateVolumeUI() {
    volumeSlider.value = String(state.volume);
    const effectivePct = state.muted ? 0 : state.volume;
    paintRangeFill(volumeSlider, effectivePct);
    volumeLabel.textContent = state.muted ? 'Mudo' : `${state.volume}%`;
    if (state.muted || state.volume === 0) {
      iconVolOn.classList.add('hidden');
      iconVolOff.classList.remove('hidden');
    } else {
      iconVolOn.classList.remove('hidden');
      iconVolOff.classList.add('hidden');
    }
  }

  function applyVolumeToPlayer() {
    localAudio.volume = Math.max(0, Math.min(1, state.volume / 100));
    localAudio.muted = state.muted;

    if (!playerReady || !ytPlayer) return;
    ytPlayer.setVolume(state.volume);
    if (state.muted) {
      ytPlayer.mute();
    } else {
      ytPlayer.unMute();
    }
  }

  function hasActiveMedia() {
    return (
      (state.mode === 'local' && localTracks.length > 0) ||
      (state.mode === 'playlist' && Boolean(state.playlistId)) ||
      (state.mode === 'queue' && state.queue.length > 0) ||
      (state.mode === 'single' && Boolean(state.singleVideoId))
    );
  }

  function updateEmptyOverlay() {
    const isLocalActive = state.mode === 'local' && localTracks.length > 0;
    localStage.classList.toggle('hidden', !isLocalActive);
    btnLocalFolder.classList.toggle('active', isLocalActive);

    if (hasActiveMedia()) {
      playerEmpty.classList.add('hidden');
    } else {
      playerEmpty.classList.remove('hidden');
    }
  }

  function pauseLocalAudio() {
    if (!localAudio.paused) {
      localAudio.pause();
    }
  }

  function pauseYouTubePlayer() {
    if (playerReady && ytPlayer && typeof ytPlayer.pauseVideo === 'function') {
      ytPlayer.pauseVideo();
    }
  }

  function renderLocalTrackList() {
    localTrackListEl.innerHTML = '';
    if (localTracks.length === 0) return;

    localTracks.forEach((track, idx) => {
      const li = document.createElement('li');
      li.className = 'local-track-item';
      const isCurrent = state.mode === 'local' && idx === state.localIndex;
      if (isCurrent) {
        li.classList.add('active');
      }

      const idxSpan = document.createElement('span');
      idxSpan.className = 'local-track-idx';
      if (isCurrent && isPlaying) {
        idxSpan.innerHTML = '<span class="eq-bars" aria-hidden="true"><i></i><i></i><i></i></span>';
      } else {
        idxSpan.textContent = String(idx + 1);
      }

      const titleSpan = document.createElement('span');
      titleSpan.className = 'local-track-title';
      titleSpan.textContent = track.title;
      titleSpan.title = track.title;

      li.appendChild(idxSpan);
      li.appendChild(titleSpan);
      li.addEventListener('click', () => {
        playLocalIndex(idx, true);
      });
      localTrackListEl.appendChild(li);
    });

    const activeEl = localTrackListEl.querySelector('.local-track-item.active');
    if (activeEl) {
      activeEl.scrollIntoView({ block: 'nearest' });
    }
  }

  function playLocalIndex(index, autoplay = true) {
    if (localTracks.length === 0) return;
    const safeIdx = ((index % localTracks.length) + localTracks.length) % localTracks.length;
    pauseYouTubePlayer();

    state.mode = 'local';
    state.localIndex = safeIdx;
    const track = localTracks[safeIdx];

    localFolderBadgeEl.textContent = `${localFolderName || 'Pasta local'} (${safeIdx + 1}/${localTracks.length})`;
    updateEmptyOverlay();
    updateTrackTitle(track.title);
    renderLocalTrackList();
    scheduleSave();

    localAudio.src = track.url;
    applyVolumeToPlayer();
    if (autoplay) {
      localAudio.play().catch(() => {
        isPlaying = false;
        updatePlayButtonUI();
        renderLocalTrackList();
      });
    } else {
      isPlaying = false;
      updatePlayButtonUI();
      renderLocalTrackList();
    }
  }

  async function pickLocalFolder() {
    const res = await window.miniPlayerAPI.pickLocalFolder();
    if (!res || res.canceled) return;
    if (res.error) {
      showFeedback(res.error, 4000);
      return;
    }
    if (!Array.isArray(res.tracks) || res.tracks.length === 0) {
      showFeedback('Nenhuma música (MP3, WAV, M4A, FLAC, OGG) encontrada nessa pasta.', 4500);
      return;
    }
    localTracks = res.tracks;
    localFolderName = res.folderName || 'Pasta local';
    state.localFolder = res.folderPath;
    showFeedback(`${localTracks.length} música(s) carregada(s) de "${localFolderName}".`, 3000);
    playLocalIndex(0, true);
  }

  function updateTrackTitle(title) {
    const clean = typeof title === 'string' && title.trim()
      ? title.trim()
      : 'Nenhuma música tocando';
    currentTitle = clean;
    trackTitleEl.textContent = clean;
    trackTitleEl.title = clean;
    window.miniPlayerAPI.reportStatus({
      title: currentTitle,
      isPlaying,
      videoId: currentVideoId(),
    });
  }

  // ---------- Lista de vídeos ("+ Adicionar à lista") ----------
  const btnToggleList = document.getElementById('btn-toggle-list');
  const listDrawer = document.getElementById('list-drawer');
  const listInput = document.getElementById('list-input');
  const btnListAdd = document.getElementById('btn-list-add');
  const listItemsEl = document.getElementById('yt-list-items');
  const listEmptyEl = document.getElementById('list-empty');
  const listCountEl = document.getElementById('list-count');
  let listOpen = false;

  function renderQueue() {
    if (!listItemsEl) return;
    listCountEl.textContent = String(state.queue.length);
    listEmptyEl.classList.toggle('hidden', state.queue.length > 0);
    listItemsEl.textContent = '';
    state.queue.forEach((item, index) => {
      const li = document.createElement('li');
      li.className = 'local-track-item';
      if (state.mode === 'queue' && index === state.currentIndex) li.classList.add('active');
      li.title = item.title || item.videoId;

      const idx = document.createElement('span');
      idx.className = 'local-track-idx';
      idx.textContent = String(index + 1);

      const title = document.createElement('span');
      title.className = 'local-track-title';
      title.textContent = item.title || `Vídeo ${item.videoId}`;

      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'list-remove-btn';
      remove.title = 'Tirar da lista';
      remove.textContent = '×';
      remove.addEventListener('click', (event) => {
        event.stopPropagation();
        removeFromQueue(index);
        renderQueue();
      });

      li.append(idx, title, remove);
      li.addEventListener('click', () => playQueueIndex(index, true));
      listItemsEl.appendChild(li);
    });
  }

  function setListOpen(open) {
    listOpen = Boolean(open);
    listDrawer.classList.toggle('hidden', !listOpen);
    btnToggleList.classList.toggle('open', listOpen);
    btnToggleList.setAttribute('aria-expanded', String(listOpen));
    window.miniPlayerAPI.setListOpen(listOpen);
    if (listOpen) {
      renderQueue();
      setTimeout(() => listInput.focus(), 50);
    }
  }

  async function fillVideoTitle(videoId) {
    try {
      const title = await window.miniPlayerAPI.getVideoTitle(videoId);
      if (!title) return;
      let changed = false;
      state.queue.forEach((item) => {
        if (item.videoId === videoId && (!item.title || item.title.startsWith('Vídeo '))) {
          item.title = title;
          changed = true;
        }
      });
      if (changed) {
        renderQueue();
        scheduleSave();
      }
    } catch {
      // keep the placeholder title
    }
  }

  function addFromListInput() {
    const raw = listInput.value.trim();
    if (!raw) {
      showFeedback('Cole o link de um vídeo do YouTube.');
      listInput.focus();
      return;
    }
    const parsed = parseYouTubeUrl(raw);
    if (!parsed || !parsed.videoId) {
      showFeedback('Link inválido. Cole o link de um vídeo do YouTube.');
      listInput.select();
      return;
    }
    if (addVideoToList(parsed.videoId)) {
      listInput.value = '';
    } else {
      listInput.select();
    }
    listInput.focus();
  }

  // Shared by the list field and the "Adicionar à lista" choice in the search window
  function addVideoToList(videoId, title) {
    if (state.queue.some((item) => item.videoId === videoId)) {
      showFeedback('Esse vídeo já está na lista.');
      return false;
    }
    const nothingPlaying = !isPlaying && (state.mode === 'queue' ? state.queue.length === 0 : true);
    addMedia({ type: 'video', videoId }, { playNow: nothingPlaying });
    const added = state.queue.find((item) => item.videoId === videoId);
    if (added && title) added.title = title;
    renderQueue();
    scheduleSave();
    showFeedback(`Vídeo adicionado à lista (${state.queue.length}).`);
    if (!title) fillVideoTitle(videoId);
    return true;
  }

  btnToggleList.addEventListener('click', () => setListOpen(!listOpen));
  btnListAdd.addEventListener('click', addFromListInput);
  listInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      addFromListInput();
    }
  });

  function playQueueIndex(index, autoplay = true) {
    if (index < 0 || index >= state.queue.length) return;
    pauseLocalAudio();
    state.mode = 'queue';
    state.currentIndex = index;
    const item = state.queue[index];
    updateEmptyOverlay();
    updateTrackTitle(item.title || `Carregando (${item.videoId})...`);
    renderQueue();
    scheduleSave();

    if (!playerReady || !ytPlayer) return;
    if (autoplay) {
      ytPlayer.loadVideoById(item.videoId);
    } else {
      ytPlayer.cueVideoById(item.videoId);
    }
  }

  // Top bar: play a video right away without adding it to "Minha lista"
  function playSingleVideo(videoId) {
    pauseLocalAudio();
    state.mode = 'single';
    state.singleVideoId = videoId;
    updateEmptyOverlay();
    updateTrackTitle('Carregando vídeo...');
    renderQueue();
    if (playerReady && ytPlayer) ytPlayer.loadVideoById(videoId);
  }

  function playFromTopBar(parsed) {
    if (!parsed) return;
    if (parsed.type === 'playlist') {
      showFeedback('Playlist carregada.');
      playPlaylist(parsed.playlistId, 0, true);
    } else if (parsed.videoId) {
      showFeedback('Reproduzindo vídeo.');
      playSingleVideo(parsed.videoId);
    }
  }

  function playPlaylist(playlistId, startIndex = 0, autoplay = true) {
    pauseLocalAudio();
    state.mode = 'playlist';
    state.playlistId = playlistId;
    state.playlistIndex = Math.max(0, startIndex);
    updateEmptyOverlay();
    updateTrackTitle('Carregando playlist do YouTube...');
    renderQueue();
    scheduleSave();

    if (!playerReady || !ytPlayer) return;
    const payload = {
      listType: 'playlist',
      list: playlistId,
      index: state.playlistIndex,
    };
    if (autoplay) {
      ytPlayer.loadPlaylist(payload);
    } else {
      ytPlayer.cuePlaylist(payload);
    }
  }

  function addMedia(parsed, { playNow = true } = {}) {
    if (!parsed) return;

    if (parsed.type === 'playlist') {
      showFeedback('Playlist carregada.');
      playPlaylist(parsed.playlistId, 0, playNow);
      return;
    }

    if (parsed.type === 'video') {
      const existingIndex = state.queue.findIndex((i) => i.videoId === parsed.videoId);
      if (existingIndex !== -1 && playNow) {
        playQueueIndex(existingIndex, true);
        showFeedback('Tocando vídeo da fila.');
        return;
      }

      const newItem = {
        videoId: parsed.videoId,
        title: `Vídeo ${parsed.videoId}`,
      };
      state.queue.push(newItem);
      const newIndex = state.queue.length - 1;

      if (playNow || (state.mode === 'queue' && state.queue.length === 1)) {
        playQueueIndex(newIndex, playNow);
        showFeedback(playNow ? 'Reproduzindo vídeo.' : 'Adicionado à fila.');
      } else {
        renderQueue();
        scheduleSave();
        showFeedback('Adicionado à fila.');
      }
    }
  }

  function removeFromQueue(index) {
    if (index < 0 || index >= state.queue.length) return;
    const wasActive = state.mode === 'queue' && index === state.currentIndex;
    state.queue.splice(index, 1);

    if (state.queue.length === 0) {
      state.currentIndex = 0;
      if (state.mode === 'queue') {
        if (playerReady && ytPlayer) ytPlayer.stopVideo();
        isPlaying = false;
        updateTrackTitle('Nenhuma música tocando');
        updatePlayButtonUI();
        updateEmptyOverlay();
      }
    } else if (wasActive) {
      const nextIdx = Math.min(index, state.queue.length - 1);
      playQueueIndex(nextIdx, isPlaying);
    } else if (index < state.currentIndex) {
      state.currentIndex -= 1;
    }

    renderQueue();
    scheduleSave();
  }

  function togglePlayPause() {
    if (!hasActiveMedia()) {
      showFeedback('Cole um link do YouTube, busque ou escolha uma pasta.');
      return;
    }

    if (state.mode === 'local') {
      if (localAudio.paused) {
        if (!localAudio.src && localTracks.length > 0) {
          playLocalIndex(state.localIndex, true);
        } else {
          localAudio.play().catch(() => {});
        }
      } else {
        localAudio.pause();
      }
      return;
    }

    if (!playerReady || !ytPlayer) return;
    const playerState = ytPlayer.getPlayerState();
    if (playerState === window.YT.PlayerState.PLAYING || playerState === window.YT.PlayerState.BUFFERING) {
      ytPlayer.pauseVideo();
    } else {
      ytPlayer.playVideo();
    }
  }

  function playNext() {
    if (state.mode === 'local') {
      if (localTracks.length === 0) return;
      playLocalIndex(state.localIndex + 1, true);
      return;
    }

    if (!playerReady || !ytPlayer) return;

    if (state.mode === 'playlist' && state.playlistId) {
      ytPlayer.nextVideo();
      return;
    }

    if (state.queue.length === 0) return;
    const nextIdx = (state.currentIndex + 1) % state.queue.length;
    playQueueIndex(nextIdx, true);
  }

  function playPrev() {
    if (state.mode === 'local') {
      if (localTracks.length === 0) return;
      playLocalIndex(state.localIndex - 1, true);
      return;
    }

    if (!playerReady || !ytPlayer) return;

    if (state.mode === 'playlist' && state.playlistId) {
      ytPlayer.previousVideo();
      return;
    }

    if (state.queue.length === 0) return;
    const prevIdx = (state.currentIndex - 1 + state.queue.length) % state.queue.length;
    playQueueIndex(prevIdx, true);
  }

  function syncTitleFromPlayer() {
    if (!playerReady || !ytPlayer || typeof ytPlayer.getVideoData !== 'function') return;
    const data = ytPlayer.getVideoData();
    if (!data || !data.title) return;

    updateTrackTitle(data.title);

    if (state.mode === 'queue' && state.queue[state.currentIndex]) {
      if (state.queue[state.currentIndex].videoId === data.video_id) {
        if (state.queue[state.currentIndex].title !== data.title) {
          state.queue[state.currentIndex].title = data.title;
          renderQueue();
          scheduleSave();
        }
      }
    } else if (state.mode === 'playlist') {
      const idx = ytPlayer.getPlaylistIndex();
      if (typeof idx === 'number' && idx >= 0 && idx !== state.playlistIndex) {
        state.playlistIndex = idx;
        scheduleSave();
      }
      renderQueue();
    }
  }

  // Official YouTube IFrame Player API callback
  window.onYouTubeIframeAPIReady = () => {
    ytPlayer = new window.YT.Player('yt-player', {
      width: '100%',
      height: '100%',
      playerVars: {
        autoplay: 0,
        controls: 1,
        rel: 0,
        enablejsapi: 1,
        playsinline: 1,
        origin: window.location.origin,
      },
      events: {
        onReady: () => {
          playerReady = true;
          applyVolumeToPlayer();

          // Restore saved media cued (without blasting audio on startup)
          if (state.mode === 'local' && localTracks.length > 0) {
            playLocalIndex(state.localIndex, false);
          } else if (state.mode === 'playlist' && state.playlistId) {
            playPlaylist(state.playlistId, state.playlistIndex, false);
          } else if (state.queue.length > 0) {
            playQueueIndex(state.currentIndex, false);
          } else {
            updateEmptyOverlay();
          }
        },
        onStateChange: (event) => {
          const YTState = window.YT.PlayerState;
          if (event.data === YTState.PLAYING) {
            isPlaying = true;
            syncTitleFromPlayer();
            updatePlayButtonUI();
            renderQueue();
          } else if (event.data === YTState.PAUSED || event.data === YTState.CUED) {
            isPlaying = false;
            syncTitleFromPlayer();
            updatePlayButtonUI();
            renderQueue();
          } else if (event.data === YTState.ENDED) {
            isPlaying = false;
            updatePlayButtonUI();
            if (state.mode === 'queue' && state.currentIndex < state.queue.length - 1) {
              playQueueIndex(state.currentIndex + 1, true);
            }
          }
        },
        onError: (event) => {
          isPlaying = false;
          updatePlayButtonUI();
          const code = event.data;
          if (code === 101 || code === 150) {
            showFeedback('O dono deste vídeo bloqueou reprodução fora do YouTube (tente outro vídeo).', 6000);
          } else if (code === 153) {
            showFeedback('Erro de origem do player oficial (código 153).', 5000);
          } else if (code === 100) {
            showFeedback('Vídeo não encontrado ou removido no YouTube.', 4500);
          } else {
            showFeedback(`Erro ao reproduzir no player oficial (código ${code}).`, 4500);
          }
        },
      },
    });
  };

  function loadYouTubeIframeAPI() {
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.async = true;
    document.head.appendChild(script);
  }

  // UI Event Listeners

  function handleInputSubmit({ playNow }) {
    const raw = urlInput.value.trim();
    if (!raw) {
      if (!playNow) {
        showFeedback('Cole um link do YouTube para adicionar à fila.');
      } else {
        window.miniPlayerAPI.openSearch('');
      }
      return;
    }

    const parsed = parseYouTubeUrl(raw);
    if (parsed) {
      urlInput.value = '';
      playFromTopBar(parsed);
    } else if (playNow) {
      // Not a YouTube URL: open the official YouTube search window with the typed query
      window.miniPlayerAPI.openSearch(raw);
    } else {
      showFeedback('Link inválido. Cole uma URL oficial do YouTube.');
    }
  }

  urlInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      handleInputSubmit({ playNow: true });
    }
  });

  btnSearch.addEventListener('click', () => {
    handleInputSubmit({ playNow: true });
  });

  btnPlayPause.addEventListener('click', togglePlayPause);
  btnNext.addEventListener('click', playNext);
  btnPrev.addEventListener('click', playPrev);

  volumeSlider.addEventListener('input', () => {
    state.volume = Number(volumeSlider.value);
    if (state.volume > 0 && state.muted) {
      state.muted = false;
    }
    updateVolumeUI();
    applyVolumeToPlayer();
    scheduleSave();
  });

  btnMute.addEventListener('click', () => {
    state.muted = !state.muted;
    updateVolumeUI();
    applyVolumeToPlayer();
    scheduleSave();
  });

  let isCheckingUpdates = false;
  let pendingReleaseUrl = null;

  async function handleCheckUpdates() {
    if (isCheckingUpdates) return;
    isCheckingUpdates = true;
    pendingReleaseUrl = null;
    feedbackEl.classList.remove('clickable');
    btnUpdate.classList.add('checking');
    showFeedback('Verificando atualizações no GitHub...', 0);

    try {
      const res = await window.miniPlayerAPI.checkUpdates();
      if (res && res.status === 'available' && res.releaseUrl) {
        // Development build: no installer to update, link to the release page
        pendingReleaseUrl = res.releaseUrl;
        feedbackEl.classList.add('clickable');
        showFeedback(`Nova versão v${res.latestVersion} disponível! Clique para ver no GitHub.`, 12000);
      } else {
        showFeedback((res && res.message) || 'Não foi possível verificar atualizações.', 4500);
      }
    } catch {
      showFeedback('Erro ao verificar atualizações.', 4000);
    } finally {
      isCheckingUpdates = false;
      btnUpdate.classList.remove('checking');
    }
  }

  btnUpdate.addEventListener('click', handleCheckUpdates);

  // ---------- Sininho: notas de atualização ----------
  const btnNotes = document.getElementById('btn-notes');
  const notesBadge = document.getElementById('notes-badge');
  const notesPanel = document.getElementById('notes-panel');
  const notesUpdateCard = document.getElementById('notes-update');
  const btnNotesInstall = document.getElementById('btn-notes-install');
  let notesData = null;

  function renderNotes(info) {
    if (!info) return;
    notesData = info;
    const unread = info.unread || 0;
    notesBadge.textContent = String(unread);
    notesBadge.classList.toggle('hidden', unread === 0);
    btnNotes.classList.toggle('has-unread', unread > 0);
    btnNotes.title = unread > 0
      ? `Você tem ${unread} ${unread === 1 ? 'novidade' : 'novidades'}`
      : 'Notas de atualização e novidades';

    document.getElementById('notes-current-version').textContent = info.currentVersion ? `(v${info.currentVersion})` : '';
    document.getElementById('notes-current-text').textContent =
      info.notes || 'Sem notas para esta versão (ou sem internet agora).';

    notesUpdateCard.classList.toggle('hidden', !info.update);
    if (info.update) {
      document.getElementById('notes-update-version').textContent = `v${info.update.version}`;
      document.getElementById('notes-update-text').textContent = info.update.notes || '';
    }
  }

  async function openNotes() {
    notesPanel.classList.remove('hidden');
    try {
      renderNotes(await window.miniPlayerAPI.markNotesRead());
    } catch {
      // ignore
    }
  }

  function closeNotes() {
    notesPanel.classList.add('hidden');
  }

  btnNotes.addEventListener('click', () => {
    if (notesPanel.classList.contains('hidden')) openNotes();
    else closeNotes();
  });
  document.getElementById('btn-notes-close').addEventListener('click', closeNotes);
  btnNotesInstall.addEventListener('click', () => {
    btnNotesInstall.disabled = true;
    btnNotesInstall.textContent = 'Baixando...';
    closeNotes();
    window.miniPlayerAPI.installUpdate();
  });
  window.miniPlayerAPI.onNotesChanged((info) => {
    renderNotes(info);
    if (!notesPanel.classList.contains('hidden')) openNotes();
  });
  window.miniPlayerAPI.getNotes().then(renderNotes).catch(() => {});

  // Update progress bar (shown while the new version downloads and installs)
  const updateBar = document.createElement('div');
  updateBar.className = 'update-progress hidden';
  updateBar.innerHTML = '<div class="update-progress-fill"></div>';
  feedbackEl.insertAdjacentElement('afterend', updateBar);
  const updateFill = updateBar.firstElementChild;

  window.miniPlayerAPI.onUpdateStatus((message) => {
    pendingReleaseUrl = null;
    feedbackEl.classList.remove('clickable');
    const match = /(\d+)%/.exec(message);
    const installing = message.startsWith('Instalando');
    if (match || installing) {
      updateBar.classList.remove('hidden');
      updateFill.style.width = `${installing ? 100 : Number(match[1])}%`;
      showFeedback(message, 0);
    } else {
      updateBar.classList.add('hidden');
      showFeedback(message, 5000);
    }
  });

  feedbackEl.addEventListener('click', () => {
    if (pendingReleaseUrl) {
      window.miniPlayerAPI.openReleaseUrl(pendingReleaseUrl);
    }
  });

  btnPin.addEventListener('click', () => {
    isPinned = !isPinned;
    btnPin.classList.toggle('pinned', isPinned);
    btnPin.setAttribute('aria-pressed', String(isPinned));
    iconUnlocked.classList.toggle('hidden', isPinned);
    iconLocked.classList.toggle('hidden', !isPinned);
    btnPin.title = isPinned
      ? 'Janela fixada na tela (clique para destravar)'
      : 'Fixar janela na tela (não ocultar ao clicar fora)';
    window.miniPlayerAPI.setPinned(isPinned);
    showFeedback(isPinned ? 'Janela travada na tela.' : 'Janela destravada.', 2200);
  });

  // Custom window drag by the top bar. Native drag regions make Windows 10 draw
  // its title bar behind the transparent window, so the main process moves it.
  const topBar = document.querySelector('.top-bar');
  if (topBar) {
    topBar.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || event.target.closest('button, input, a')) return;
      topBar.setPointerCapture(event.pointerId);
      window.miniPlayerAPI.dragStart();
    });
    const endDrag = () => window.miniPlayerAPI.dragEnd();
    topBar.addEventListener('pointerup', endDrag);
    topBar.addEventListener('pointercancel', endDrag);
    topBar.addEventListener('lostpointercapture', endDrag);
  }

  btnHide.addEventListener('click', () => {
    window.miniPlayerAPI.minimizeToIsland();
  });

  // Island on/off
  const btnIsland = document.getElementById('btn-island');
  function renderIslandButton(enabled) {
    btnIsland.classList.toggle('active', enabled);
    btnIsland.setAttribute('aria-pressed', String(enabled));
    btnIsland.title = enabled
      ? 'Ilha ligada: ao minimizar (–), o DigoPLAY vira uma pílula no topo da tela. Clique para desligar.'
      : 'Ilha desligada. Clique para ligar a pílula no topo da tela ao minimizar (–).';
  }
  window.miniPlayerAPI.getIslandEnabled().then(renderIslandButton).catch(() => {});
  btnIsland.addEventListener('click', async () => {
    const enabled = await window.miniPlayerAPI.setIslandEnabled(!btnIsland.classList.contains('active'));
    renderIslandButton(enabled);
    showFeedback(enabled ? 'Ilha ligada: aparece no topo da tela ao minimizar.' : 'Ilha desligada.', 2500);
  });

  btnEmptySearch.addEventListener('click', () => {
    window.miniPlayerAPI.openSearch('');
  });

  function closeLocalFolder() {
    pauseLocalAudio();
    localAudio.removeAttribute('src');
    localAudio.load();
    localTracks = [];
    localFolderName = '';
    state.localFolder = null;
    state.localIndex = 0;
    state.mode = state.playlistId ? 'playlist' : 'queue';
    isPlaying = false;

    if (state.mode === 'playlist' && state.playlistId) {
      playPlaylist(state.playlistId, state.playlistIndex, false);
    } else if (state.queue.length > 0) {
      playQueueIndex(state.currentIndex, false);
    } else {
      updateTrackTitle('Nenhuma música tocando');
      updateEmptyOverlay();
      updatePlayButtonUI();
    }
    renderLocalTrackList();
    scheduleSave();
    showFeedback('Pasta removida.', 2200);
  }

  btnLocalFolder.addEventListener('click', pickLocalFolder);
  btnEmptyFolder.addEventListener('click', pickLocalFolder);
  btnChangeFolder.addEventListener('click', pickLocalFolder);
  btnCloseFolder.addEventListener('click', closeLocalFolder);

  // Local <audio> events
  localAudio.addEventListener('play', () => {
    if (state.mode !== 'local') return;
    isPlaying = true;
    updatePlayButtonUI();
    renderLocalTrackList();
  });

  localAudio.addEventListener('pause', () => {
    if (state.mode !== 'local') return;
    isPlaying = false;
    updatePlayButtonUI();
    renderLocalTrackList();
  });

  localAudio.addEventListener('loadedmetadata', () => {
    if (state.mode === 'local') syncProgressUI();
  });

  localAudio.addEventListener('ended', () => {
    if (state.mode !== 'local') return;
    if (localTracks.length > 1) {
      playLocalIndex(state.localIndex + 1, true);
    } else {
      isPlaying = false;
      updatePlayButtonUI();
    }
  });

  localAudio.addEventListener('error', () => {
    if (state.mode !== 'local') return;
    isPlaying = false;
    updatePlayButtonUI();
    showFeedback('Não foi possível reproduzir este arquivo de áudio.', 4000);
  });

  progressSlider.addEventListener('input', () => {
    isSeeking = true;
    const pct = Number(progressSlider.value);
    paintRangeFill(progressSlider, pct);
    let duration = 0;
    if (state.mode === 'local') {
      duration = Number.isFinite(localAudio.duration) ? localAudio.duration : 0;
    } else if (playerReady && ytPlayer && typeof ytPlayer.getDuration === 'function') {
      duration = ytPlayer.getDuration();
    }
    if (duration > 0) {
      timeCurrentEl.textContent = formatTime((pct / 100) * duration);
    }
  });

  progressSlider.addEventListener('change', () => {
    const pct = Number(progressSlider.value);
    if (state.mode === 'local') {
      const duration = Number.isFinite(localAudio.duration) ? localAudio.duration : 0;
      if (duration > 0) {
        localAudio.currentTime = (pct / 100) * duration;
      }
    } else if (playerReady && ytPlayer) {
      const duration = typeof ytPlayer.getDuration === 'function' ? ytPlayer.getDuration() : 0;
      if (duration > 0) {
        ytPlayer.seekTo((pct / 100) * duration, true);
      }
    }
    isSeeking = false;
  });

  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      window.miniPlayerAPI.hideWindow();
    } else if (event.code === 'Space' && !(document.activeElement && document.activeElement.tagName === 'INPUT' && document.activeElement.type === 'text')) {
      event.preventDefault();
      togglePlayPause();
    }
  });

  // IPC events from main process
  window.miniPlayerAPI.onListAdd(({ videoId, title }) => {
    addVideoToList(videoId, title);
  });

  window.miniPlayerAPI.onMediaSelected((parsed) => {
    playFromTopBar(parsed);
  });

  window.miniPlayerAPI.onPlayerCommand((command) => {
    if (command === 'togglePlay') togglePlayPause();
    else if (command === 'next') playNext();
    else if (command === 'prev') playPrev();
    else if (command === 'checkUpdates') handleCheckUpdates();
  });

  // Initialize
  async function init() {
    const saved = await window.miniPlayerAPI.loadState();
    if (saved && typeof saved === 'object') {
      state = { ...state, ...saved };
    }
    if (state.mode === 'local' && state.localFolder) {
      const restored = await window.miniPlayerAPI.loadSavedLocalFolder();
      if (restored && Array.isArray(restored.tracks) && restored.tracks.length > 0) {
        localTracks = restored.tracks;
        localFolderName = restored.folderName || 'Pasta local';
        playLocalIndex(state.localIndex, false);
      } else {
        state.mode = 'queue';
      }
    }
    updateVolumeUI();
    updateEmptyOverlay();
    renderQueue();
    updatePlayButtonUI();
    loadYouTubeIframeAPI();
  }

  init();
})();
