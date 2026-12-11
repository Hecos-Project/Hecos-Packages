/**
 * search_chat_card_media.js
 * Media previews (video grid, photo wall, audio list, files), lightbox,
 * and inline video player for Hecos Net Search chat cards.
 */
(function (global) {
  'use strict';

  function escapeHtml(str) {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function buildMediaHtml(session, cardId, maxPreview = 6) {
    const results = session.results || [];
    const mediaItems = [];

    results.forEach((r, idx) => {
      const cat = (r.category || '').toLowerCase();
      const eng = (r.engine || '').toLowerCase();
      const url = r.url || '';
      const mUrl = r.media_url || '';
      const thumb = r.thumbnail_url || (cat === 'images' ? url : '');

      const isVideo = cat === 'videos' || eng.includes('video') || eng === 'dailymotion' || eng === 'peertube' ||
        /\.(mp4|webm|mkv|mov|avi)$/i.test(mUrl || url) || /(youtube\.com\/watch|youtu\.be|dailymotion\.com|vimeo\.com)/i.test(url);
      const isAudio = cat === 'audio' || /\.(mp3|wav|ogg|m4a|flac)$/i.test(mUrl || url);
      const isImage = !isVideo && !isAudio && (cat === 'images' || Boolean(thumb));
      const isFile = cat === 'files' || /\.(pdf|docx?|xlsx?|zip|rar|7z|tar\.gz|epub|mobi)$/i.test(url);

      if (isVideo || isAudio || isImage || isFile) {
        mediaItems.push({
          idx: idx + 1,
          type: isVideo ? 'video' : isAudio ? 'audio' : isFile ? 'file' : 'image',
          result: r,
          thumb,
          mediaUrl: mUrl || url,
        });
      }
    });

    if (mediaItems.length === 0) return '';

    const visibleItems = mediaItems.slice(0, maxPreview);
    const hiddenCount = mediaItems.length - maxPreview;

    const videos = visibleItems.filter(m => m.type === 'video');
    const images = visibleItems.filter(m => m.type === 'image');
    const audios = visibleItems.filter(m => m.type === 'audio');
    const files = visibleItems.filter(m => m.type === 'file');

    let html = `
      <div class="hsearch-media-header">
        <span class="hsearch-media-title"><i class="fas fa-photo-video"></i> Media Previews Found (${mediaItems.length})</span>
      </div>
    `;

    if (videos.length > 0) {
      html += '<div class="hsearch-video-grid">';
      videos.forEach(v => {
        const r = v.result;
        const dur = r.metadata && r.metadata.duration ? r.metadata.duration : '';
        const safeThumb = v.thumb ? escapeHtml(v.thumb) : '';
        const safeUrl = escapeHtml(r.url);
        const safeTitle = escapeHtml(r.title || 'Video');
        const engName = escapeHtml(r.engine || 'video');
        const vidId = `vid-${session.id}-${v.idx}`;

        html += `
          <div class="hsearch-video-card" id="${vidId}-card">
            <div class="hsearch-video-thumb" onclick="window.playHSearchVideo('${session.id}', ${v.idx})">
              ${safeThumb ? `<img src="${safeThumb}" alt="${safeTitle}" loading="lazy" onerror="this.style.display='none';">` : '<div class="hsearch-video-placeholder"><i class="fas fa-film"></i></div>'}
              <div class="hsearch-video-play-overlay"><i class="fas fa-play"></i></div>
              ${dur ? `<span class="hsearch-duration-pill">${escapeHtml(dur)}</span>` : ''}
              <span class="hsearch-engine-pill">${engName}</span>
            </div>
            <div class="hsearch-video-info">
              <a href="${safeUrl}" target="_blank" class="hsearch-video-title" title="${safeTitle}">${safeTitle}</a>
              <div class="hsearch-video-actions">
                <button class="hsearch-vbtn hsearch-vbtn-play" onclick="window.playHSearchVideo('${session.id}', ${v.idx})">
                  <i class="fas fa-play"></i> Watch
                </button>
                <a href="${safeUrl}" target="_blank" class="hsearch-vbtn hsearch-vbtn-link">
                  <i class="fas fa-external-link-alt"></i> Source
                </a>
              </div>
            </div>
            <div class="hsearch-video-inline-player" id="${vidId}-player" style="display:none;"></div>
          </div>
        `;
      });
      html += '</div>';
    }

    if (images.length > 0) {
      html += '<div class="hsearch-photo-wall">';
      images.forEach(img => {
        const r = img.result;
        const thumbUrl = img.thumb || r.url;
        const fullUrl = r.media_url || r.url;
        const safeTitle = escapeHtml(r.title || 'Immagine');

        html += `
          <div class="hsearch-img-wrap" onclick="window.openHSearchLightbox('${escapeHtml(fullUrl)}')" title="${safeTitle}">
            <img src="${escapeHtml(thumbUrl)}" alt="${safeTitle}" loading="lazy" onerror="this.parentElement.style.display='none';">
            <div class="hsearch-img-overlay">
              <span class="hsearch-img-title">${safeTitle}</span>
              <span class="hsearch-img-btn"><i class="fas fa-expand"></i></span>
            </div>
          </div>
        `;
      });
      html += '</div>';
    }

    if (audios.length > 0) {
      html += '<div class="hsearch-audio-list">';
      audios.forEach(aud => {
        const r = aud.result;
        const safeTitle = escapeHtml(r.title || 'Audio Track');
        const safeAudio = escapeHtml(aud.mediaUrl);
        html += `
          <div class="hsearch-audio-card">
            <div class="hsearch-audio-info">
              <span class="hsearch-audio-icon"><i class="fas fa-music"></i></span>
              <span class="hsearch-audio-title">${safeTitle}</span>
              <span class="hsearch-engine-pill">${escapeHtml(r.engine)}</span>
            </div>
            <audio controls preload="none" class="hsearch-audio-player">
              <source src="${safeAudio}">
              Your browser does not support audio playback.
            </audio>
          </div>
        `;
      });
      html += '</div>';
    }

    if (files.length > 0) {
      html += '<div class="hsearch-files-list">';
      files.forEach(f => {
        const r = f.result;
        const ext = (r.url.split('.').pop() || 'file').toUpperCase().slice(0, 5);
        html += `
          <div class="hsearch-file-card">
            <div class="hsearch-file-icon"><i class="fas fa-file-download"></i></div>
            <div class="hsearch-file-details">
              <a href="${escapeHtml(r.url)}" target="_blank" class="hsearch-file-name">${escapeHtml(r.title || r.url)}</a>
              <span class="hsearch-file-meta"><span class="hsearch-ext-badge">${ext}</span> ${escapeHtml(r.engine)}</span>
            </div>
            <a href="${escapeHtml(r.url)}" target="_blank" download class="hsearch-file-btn">
              <i class="fas fa-download"></i> Download
            </a>
          </div>
        `;
      });
      html += '</div>';
    }

    if (hiddenCount > 0) {
      html += `
        <div class="hsearch-more-media">
          <a href="/search?session=${session.id}&tab=media" target="_blank" class="hsearch-btn-more">
            <i class="fas fa-th"></i> Show ${hiddenCount} more media in console
          </a>
        </div>
      `;
    }

    return html;
  }

  function openHSearchLightbox(url) {
    if (typeof global.openLightbox === 'function') {
      global.openLightbox(url);
      return;
    }
    let lb = document.getElementById('hsearch-fallback-lightbox');
    if (!lb) {
      lb = document.createElement('div');
      lb.id = 'hsearch-fallback-lightbox';
      lb.className = 'hsearch-lightbox-modal';
      lb.innerHTML = `
        <span class="hsearch-lightbox-close" onclick="this.parentElement.style.display='none'">✕</span>
        <img id="hsearch-fallback-lightbox-img" src="" alt="Fullscreen Preview">
      `;
      lb.onclick = (e) => { if (e.target === lb) lb.style.display = 'none'; };
      document.body.appendChild(lb);
    }
    const img = document.getElementById('hsearch-fallback-lightbox-img');
    if (img) img.src = url;
    lb.style.display = 'flex';
  }

  function playHSearchVideo(session, idx) {
    if (!session || !session.results || !session.results[idx - 1]) return;
    const r = session.results[idx - 1];
    const playerWrap = document.getElementById(`vid-${session.id}-${idx}-player`);
    if (!playerWrap) return;

    if (playerWrap.style.display === 'block') {
      playerWrap.style.display = 'none';
      playerWrap.innerHTML = '';
      return;
    }

    const url = r.media_url || r.url;

    if (/\.(mp4|webm|ogg)$/i.test(url)) {
      playerWrap.innerHTML = `
        <video controls autoplay style="width:100%; border-radius:8px; max-height:360px; background:#000;">
          <source src="${escapeHtml(url)}">
        </video>
      `;
      playerWrap.style.display = 'block';
      return;
    }

    const ytMatch = url.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/)([a-zA-Z0-9_-]{11})/);
    if (ytMatch) {
      playerWrap.innerHTML = `
        <div style="position:relative; padding-bottom:56.25%; height:0; overflow:hidden; border-radius:8px;">
          <iframe src="https://www.youtube.com/embed/${ytMatch[1]}?autoplay=1"
                  style="position:absolute; top:0; left:0; width:100%; height:100%; border:0;"
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                  allowfullscreen></iframe>
        </div>
      `;
      playerWrap.style.display = 'block';
      return;
    }

    if (url.includes('/w/') || url.includes('/videos/watch/')) {
      const embedUrl = url.replace('/videos/watch/', '/videos/embed/').replace('/w/', '/videos/embed/');
      playerWrap.innerHTML = `
        <div style="position:relative; padding-bottom:56.25%; height:0; overflow:hidden; border-radius:8px;">
          <iframe src="${escapeHtml(embedUrl)}?autoplay=1"
                  style="position:absolute; top:0; left:0; width:100%; height:100%; border:0;"
                  sandbox="allow-same-origin allow-scripts allow-popups"
                  allowfullscreen></iframe>
        </div>
      `;
      playerWrap.style.display = 'block';
      return;
    }

    global.open(url, '_blank', 'noopener,noreferrer');
  }

  global.HSearchChatMedia = {
    escapeHtml,
    buildMediaHtml,
    openHSearchLightbox,
    playHSearchVideo,
  };
})(window);
