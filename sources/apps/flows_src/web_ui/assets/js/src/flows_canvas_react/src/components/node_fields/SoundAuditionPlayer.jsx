import React, { useState, useEffect, useRef, useMemo } from 'react';

function fmtTime(sec) {
  const n = Number(sec);
  if (!Number.isFinite(n) || n < 0) return '0:00';
  const m = Math.floor(n / 60);
  const s = Math.floor(n % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

/**
 * Collapsible Advanced Sound Audition Player for Flows sound nodes.
 * Supports Prev, Play/Pause, Stop, Next, Loop, Auto-Next (sequential play-all),
 * clickable progress bar scrubber, and quick prefix/name filter.
 */
export default function SoundAuditionPlayer({ sounds, value, onSelect }) {
  const [filter, setFilter] = useState('');
  const [isPlaying, setIsPlaying] = useState(false);
  const [loop, setLoop] = useState(false);
  const [autoNext, setAutoNext] = useState(false);
  const [curTime, setCurTime] = useState(0);
  const [duration, setDuration] = useState(0);

  const audioRef = useRef(null);
  const loadedFileRef = useRef('');
  const autoTimerRef = useRef(null);
  const seqRef = useRef(0);
  const loopRef = useRef(false);
  const autoNextRef = useRef(false);

  useEffect(() => {
    loopRef.current = loop;
    if (audioRef.current) audioRef.current.loop = loop;
  }, [loop]);

  useEffect(() => {
    autoNextRef.current = autoNext;
  }, [autoNext]);

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return sounds || [];
    return (sounds || []).filter(
      (s) =>
        String(s.filename || '').toLowerCase().includes(q) ||
        String(s.label || '').toLowerCase().includes(q)
    );
  }, [sounds, filter]);

  const filteredRef = useRef(filtered);
  useEffect(() => { filteredRef.current = filtered; }, [filtered]);

  const currentIdx = useMemo(
    () => filtered.findIndex((s) => s.filename === value),
    [filtered, value]
  );
  const currentMeta = currentIdx >= 0 ? filtered[currentIdx] : null;

  const clearAutoTimer = () => {
    if (autoTimerRef.current) {
      clearTimeout(autoTimerRef.current);
      autoTimerRef.current = null;
    }
  };

  const destroyAudio = () => {
    clearAutoTimer();
    if (audioRef.current) {
      try {
        audioRef.current.pause();
        audioRef.current.currentTime = 0;
        audioRef.current.src = '';
      } catch (_) {}
      audioRef.current = null;
    }
    loadedFileRef.current = '';
  };

  const stop = () => {
    seqRef.current += 1;
    destroyAudio();
    setIsPlaying(false);
    setCurTime(0);
    setDuration(currentMeta && currentMeta.duration_sec ? Number(currentMeta.duration_sec) : 0);
  };

  useEffect(() => () => {
    seqRef.current += 1;
    destroyAudio();
  }, []);

  // Sync duration display if user changes dropdown externally
  useEffect(() => {
    if (value !== loadedFileRef.current) {
      setCurTime(0);
      setDuration(currentMeta && currentMeta.duration_sec ? Number(currentMeta.duration_sec) : 0);
    }
  }, [value, currentMeta]);

  const playFile = (filename) => {
    if (!filename) return;
    const mySeq = ++seqRef.current;
    destroyAudio();

    const audio = new Audio('/assets/sounds/' + encodeURIComponent(filename));
    audio.loop = loopRef.current;
    audioRef.current = audio;
    loadedFileRef.current = filename;

    audio.addEventListener('loadedmetadata', () => {
      if (audioRef.current === audio) setDuration(audio.duration || 0);
    });
    audio.addEventListener('timeupdate', () => {
      if (audioRef.current === audio) {
        setCurTime(audio.currentTime || 0);
        if (Number.isFinite(audio.duration)) setDuration(audio.duration);
      }
    });
    audio.addEventListener('play', () => {
      if (audioRef.current === audio) setIsPlaying(true);
    });
    audio.addEventListener('pause', () => {
      if (audioRef.current === audio) setIsPlaying(false);
    });
    audio.addEventListener('ended', () => {
      if (audioRef.current !== audio || mySeq !== seqRef.current) return;
      if (loopRef.current) return;
      setIsPlaying(false);
      if (autoNextRef.current) {
        clearAutoTimer();
        autoTimerRef.current = setTimeout(() => {
          if (mySeq !== seqRef.current || !autoNextRef.current) return;
          stepTrack(1, true, filename);
        }, 360);
      }
    });

    audio.play().catch(() => {
      if (audioRef.current === audio) setIsPlaying(false);
    });
  };

  const stepTrack = (delta, shouldPlay = true, baseFilename = null) => {
    const list = filteredRef.current || [];
    if (!list.length) return;
    const refName = baseFilename !== null ? baseFilename : value;
    let idx = list.findIndex((s) => s.filename === refName);
    if (idx === -1) {
      idx = delta >= 0 ? 0 : list.length - 1;
    } else {
      idx = (idx + delta + list.length) % list.length;
    }
    const next = list[idx];
    if (onSelect) onSelect(next.filename);
    if (shouldPlay) playFile(next.filename);
    else stop();
  };

  const togglePlayPause = () => {
    const list = filtered;
    if (!list.length) return;

    if (audioRef.current && loadedFileRef.current === value) {
      if (audioRef.current.paused) {
        audioRef.current.play().catch(() => {});
      } else {
        clearAutoTimer();
        audioRef.current.pause();
      }
      return;
    }

    let target = list.find((s) => s.filename === value);
    if (!target) {
      target = list[0];
      if (onSelect) onSelect(target.filename);
    }
    playFile(target.filename);
  };

  const handleSeek = (e) => {
    if (!audioRef.current || !Number.isFinite(audioRef.current.duration) || audioRef.current.duration <= 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    audioRef.current.currentTime = ratio * audioRef.current.duration;
    setCurTime(audioRef.current.currentTime);
  };

  const pct = duration > 0 ? Math.max(0, Math.min(100, (curTime / duration) * 100)) : 0;

  return (
    <div style={{
      marginTop: '7px',
      padding: '8px 9px',
      borderRadius: '7px',
      border: '1px solid rgba(56, 189, 248, 0.28)',
      background: 'rgba(6, 12, 24, 0.55)',
      display: 'flex',
      flexDirection: 'column',
      gap: '6px',
    }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px', fontSize: '0.68rem' }}>
        <span style={{
          fontWeight: 600,
          color: '#e2e8f0',
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          display: 'inline-flex',
          alignItems: 'center',
          gap: '5px',
          minWidth: 0,
        }} title={currentMeta ? currentMeta.filename : ''}>
          <i className="fas fa-compact-disc" style={{ color: '#38bdf8', flexShrink: 0 }} />
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {currentMeta ? currentMeta.filename : 'Press Play / Next to audition'}
          </span>
        </span>
        <span style={{ fontSize: '0.63rem', color: 'rgba(255,255,255,0.45)', fontFamily: 'monospace', flexShrink: 0 }}>
          {filtered.length ? (currentIdx >= 0 ? `#${currentIdx + 1}/${filtered.length}` : `${filtered.length}`) : '0'}
        </span>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: '7px' }}>
        <div
          onClick={handleSeek}
          title="Click to seek"
          style={{
            flex: 1,
            height: '5px',
            borderRadius: '999px',
            background: 'rgba(255,255,255,0.1)',
            overflow: 'hidden',
            cursor: 'pointer',
          }}
        >
          <div style={{
            width: `${pct}%`,
            height: '100%',
            background: 'linear-gradient(90deg, #0ea5e9, #38bdf8)',
            transition: 'width 0.08s linear',
          }} />
        </div>
        <span style={{ fontSize: '0.62rem', fontFamily: 'monospace', color: 'rgba(255,255,255,0.5)', minWidth: '58px', textAlign: 'right' }}>
          {fmtTime(curTime)} / {fmtTime(duration)}
        </span>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: '4px' }}>
        <button
          type="button"
          className="hc-btn secondary"
          style={{ padding: '5px 0', fontSize: '0.7rem', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
          title="Previous sound & play"
          aria-label="Previous sound"
          onClick={() => stepTrack(-1, true)}
        >
          <i className="fas fa-backward-step" />
        </button>
        <button
          type="button"
          className="hc-btn secondary"
          style={{
            padding: '5px 0',
            fontSize: '0.7rem',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: isPlaying ? 'rgba(14,165,233,0.22)' : undefined,
            borderColor: isPlaying ? 'rgba(56,189,248,0.65)' : undefined,
            color: isPlaying ? '#7dd3fc' : undefined,
          }}
          title={isPlaying ? 'Pause' : 'Play'}
          aria-label={isPlaying ? 'Pause' : 'Play'}
          onClick={togglePlayPause}
        >
          <i className={isPlaying ? 'fas fa-pause' : 'fas fa-play'} />
        </button>
        <button
          type="button"
          className="hc-btn secondary"
          style={{ padding: '5px 0', fontSize: '0.7rem', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
          title="Stop & reset to 0:00"
          aria-label="Stop"
          onClick={stop}
        >
          <i className="fas fa-stop" />
        </button>
        <button
          type="button"
          className="hc-btn secondary"
          style={{ padding: '5px 0', fontSize: '0.7rem', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
          title="Next sound & play"
          aria-label="Next sound"
          onClick={() => stepTrack(1, true)}
        >
          <i className="fas fa-forward-step" />
        </button>
        <button
          type="button"
          className="hc-btn secondary"
          style={{
            padding: '5px 0',
            fontSize: '0.7rem',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: autoNext ? 'rgba(14,165,233,0.22)' : undefined,
            borderColor: autoNext ? 'rgba(56,189,248,0.65)' : undefined,
            color: autoNext ? '#7dd3fc' : undefined,
          }}
          title={autoNext ? 'Auto-Next ON: plays all sounds sequentially (click to disable)' : 'Auto-Next: play all sounds one after another automatically'}
          aria-label="Auto-Next sequential playback"
          onClick={() => {
            const next = !autoNext;
            setAutoNext(next);
            if (next) setLoop(false);
          }}
        >
          <i className="fas fa-forward" />
        </button>
        <button
          type="button"
          className="hc-btn secondary"
          style={{
            padding: '5px 0',
            fontSize: '0.7rem',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: loop ? 'rgba(14,165,233,0.22)' : undefined,
            borderColor: loop ? 'rgba(56,189,248,0.65)' : undefined,
            color: loop ? '#7dd3fc' : undefined,
          }}
          title={loop ? 'Loop ON: repeating current sound (click to disable)' : 'Loop: repeat current sound continuously'}
          aria-label="Loop current sound"
          onClick={() => {
            const next = !loop;
            setLoop(next);
            if (next) setAutoNext(false);
          }}
        >
          <i className="fas fa-repeat" />
        </button>
      </div>

      <input
        type="search"
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
        placeholder="Filter (sec_, story_, animal_, scifi_…)"
        style={{
          width: '100%',
          boxSizing: 'border-box',
          padding: '4px 7px',
          fontSize: '0.68rem',
          borderRadius: '5px',
          border: '1px solid rgba(255,255,255,0.12)',
          background: 'rgba(0,0,0,0.35)',
          color: '#e2e8f0',
        }}
      />
    </div>
  );
}
