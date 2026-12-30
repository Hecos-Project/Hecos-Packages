import React, { useState, useEffect, useRef } from 'react';
import SoundAuditionPlayer from './SoundAuditionPlayer.jsx';

/**
 * Sound selection field with real audio duration labels, long-file warning,
 * auto-stop on selection change, collapsible Advanced Audition Player,
 * and fallback to system explorer APIs.
 */
export default function SoundField({ label, value, onChange }) {
  const [sounds, setSounds] = useState([]); // [{ filename, label, duration_sec, duration_label, is_long }]
  const [loading, setLoading] = useState(true);
  const [isPicking, setIsPicking] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const audioRef = useRef(null);

  const stopPreview = () => {
    if (audioRef.current) {
      try {
        audioRef.current.pause();
        audioRef.current.currentTime = 0;
      } catch (_) {}
      audioRef.current = null;
    }
    setIsPlaying(false);
  };

  useEffect(() => {
    let active = true;
    fetch('/api/ext/companion/sounds', { cache: 'no-store' })
      .then(r => r.json())
      .then(data => {
        if (active && data && data.ok && Array.isArray(data.sounds)) {
          setSounds(data.sounds);
          setLoading(false);
          return;
        }
        throw new Error('fallback');
      })
      .catch(() => {
        fetch('/api/system/explorer/ls', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: 'C:\\Hecos\\hecos\\assets\\sounds' })
        })
          .then(r => r.json())
          .then(data => {
            if (active && data.ok && data.entries) {
              setSounds(
                data.entries
                  .filter(e => e.type === 'file' && e.name.match(/\.(wav|mp3|ogg)$/i))
                  .map(e => ({ filename: e.name, label: e.name, duration_sec: null, duration_label: '', is_long: false }))
              );
            }
            if (active) setLoading(false);
          })
          .catch(() => { if (active) setLoading(false); });
      });
    return () => { active = false; };
  }, []);

  useEffect(() => () => stopPreview(), []);

  const handleSelectChange = (newVal) => {
    stopPreview();
    onChange(newVal);
  };

  const handleBrowse = async () => {
    setIsPicking(true);
    try {
      const res = await fetch('/api/system/explorer/pick-native', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Hecos — Select Sound File',
          initialdir: 'C:\\Hecos\\hecos\\assets\\sounds',
          filetypes: [['Audio Files', '*.wav *.mp3 *.ogg'], ['All Files', '*.*']]
        })
      });
      const data = await res.json();
      if (data.ok && data.path) {
        const base = data.path.split('\\').pop().split('/').pop();
        if (!sounds.some(s => s.filename === base)) {
          setSounds(prev => [...prev, { filename: base, label: base, duration_sec: null, duration_label: '', is_long: false }]);
        }
        handleSelectChange(base);
      }
    } catch (e) { console.error(e); }
    setIsPicking(false);
  };

  const togglePlay = () => {
    if (isPlaying) {
      stopPreview();
      return;
    }
    if (!value) return;
    stopPreview();

    const audio = new Audio('/assets/sounds/' + encodeURIComponent(value));
    audio.onended = () => setIsPlaying(false);
    audio.onerror = () => setIsPlaying(false);
    audioRef.current = audio;
    setIsPlaying(true);
    audio.play().catch(() => setIsPlaying(false));
  };

  const selectedMeta = sounds.find(s => s.filename === value);

  return (
    <div className="hc-field">
      <label>{label}</label>
      <div style={{ display: 'flex', gap: '6px', marginTop: '4px' }}>
        <select style={{ flex: 1, minWidth: 0 }} value={value || ''} onChange={e => handleSelectChange(e.target.value)}>
          <option value="">-- Select a sound --</option>
          {loading && <option disabled>Loading...</option>}
          {sounds.map(s => {
            const durTxt = s.duration_label ? ` (${s.duration_label}${s.is_long ? ' · Long' : ''})` : '';
            return (
              <option key={s.filename} value={s.filename}>
                {s.filename}{durTxt}
              </option>
            );
          })}
          {value && !sounds.some(s => s.filename === value) && <option value={value}>{value}</option>}
        </select>
        <button
          type="button"
          className="hc-btn secondary"
          style={{ flex: 'none', padding: '0 8px', color: isPlaying ? '#ef4444' : undefined }}
          title={isPlaying ? 'Stop Preview' : 'Preview Audio'}
          onClick={togglePlay}
        >
          <i className={isPlaying ? 'fas fa-stop' : 'fas fa-play'} />
        </button>
        <button type="button" className="hc-btn secondary" style={{ flex: 'none', padding: '0 8px' }} onClick={handleBrowse} disabled={isPicking} title="Browse sound file">
          {isPicking ? <i className="fas fa-spinner fa-spin" /> : <i className="fas fa-folder-open" />}
        </button>
        <button
          type="button"
          className="hc-btn secondary"
          style={{
            flex: 'none',
            padding: '0 8px',
            background: showAdvanced ? 'rgba(14,165,233,0.22)' : undefined,
            borderColor: showAdvanced ? 'rgba(56,189,248,0.65)' : undefined,
            color: showAdvanced ? '#7dd3fc' : undefined,
          }}
          title="Advanced Sound Audition Player (Prev / Next / Auto-Next / Loop / Pause)"
          onClick={() => {
            stopPreview();
            setShowAdvanced((v) => !v);
          }}
        >
          <i className="fas fa-compact-disc" />
        </button>
      </div>
      {showAdvanced && (
        <SoundAuditionPlayer
          sounds={sounds}
          value={value}
          onSelect={(fname) => {
            stopPreview();
            onChange(fname);
          }}
        />
      )}
      {selectedMeta && selectedMeta.is_long && (
        <div style={{ marginTop: '4px', fontSize: '10.5px', color: '#fbbf24', display: 'flex', alignItems: 'center', gap: '5px' }}>
          <i className="fas fa-clock" />
          <span>Long audio ({selectedMeta.duration_label}) — capped by Max Duration (default 5s; set 0 for full file).</span>
        </div>
      )}
    </div>
  );
}
