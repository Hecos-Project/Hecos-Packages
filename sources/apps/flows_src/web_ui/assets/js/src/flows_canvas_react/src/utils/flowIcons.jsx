import React from 'react';

// Canonical FontAwesome 6 icons + semantic colors aligned with
// `hecos/config/icon_map.json` (`docs_ai/ICON_MAP.md`).
// STRICT RULE: `fa-bolt` / ⚡ is reserved exclusively for Global Presets.

const CATEGORY_ICON_MAP = {
  AUDIO:      { cls: 'fas fa-volume-up',         color: '#34d399' },
  LOGIC:      { cls: 'fas fa-code-branch',       color: '#fbbf24' },
  TRIGGER:    { cls: 'fas fa-satellite-dish',    color: '#c084fc' },
  CONTROL:    { cls: 'fas fa-play',              color: '#34d399' },
  MAIL:       { cls: 'fas fa-envelope',          color: '#a78bfa' },
  MESSAGING:  { cls: 'fas fa-comments',          color: '#38bdf8' },
  DATA:       { cls: 'fas fa-cloud-sun',         color: '#38bdf8' },
  TIME:       { cls: 'fas fa-calendar',          color: '#fbbf24' },
  MEDIA:      { cls: 'fas fa-clapperboard',      color: '#f472b6' },
  SYSTEM:     { cls: 'fas fa-terminal',          color: '#00f3ff' },
  BROWSER:    { cls: 'fas fa-globe',             color: '#38bdf8' },
  VISION:     { cls: 'fas fa-video',             color: '#f472b6' },
  MEMORY:     { cls: 'fas fa-brain',             color: '#a78bfa' },
  AUTOMATION: { cls: 'fas fa-computer-mouse',    color: '#38bdf8' },
  PLUGINS:    { cls: 'fas fa-plug',              color: '#94a3b8' },
  AI:         { cls: 'fas fa-brain',             color: '#a78bfa' },
  FLOWS:      { cls: 'fas fa-diagram-project',   color: '#a78bfa' },
  SUBFLOWS:   { cls: 'fas fa-puzzle-piece',      color: '#a78bfa' },
  COMPANION:  { cls: 'fas fa-robot',             color: '#a78bfa' },
  PACKAGE:    { cls: 'fas fa-box-open',          color: '#fbbf24' },
  USER:       { cls: 'fas fa-microphone',        color: '#34d399' },
  GENERAL:    { cls: 'fas fa-cube',              color: '#94a3b8' },
};

const MODULE_ICON_MAP = {
  ACTION_PLANS:     { cls: 'fas fa-list-check',       color: '#38bdf8' },
  AI:               { cls: 'fas fa-brain',            color: '#a78bfa' },
  AUDIO:            { cls: 'fas fa-volume-up',        color: '#34d399' },
  AUTOMATION:       { cls: 'fas fa-computer-mouse',   color: '#38bdf8' },
  AWARENESS:        { cls: 'fas fa-compass',          color: '#38bdf8' },
  BROWSER:          { cls: 'fas fa-globe',            color: '#38bdf8' },
  BUILDER:          { cls: 'fas fa-toolbox',          color: '#fb923c' },
  CALENDAR:         { cls: 'fas fa-calendar',         color: '#fbbf24' },
  CODER:            { cls: 'fas fa-laptop-code',      color: '#38bdf8' },
  COMPANION:        { cls: 'fas fa-robot',            color: '#a78bfa' },
  COMPANION_CTRL:   { cls: 'fas fa-robot',            color: '#a78bfa' },
  CONTACTS:         { cls: 'fas fa-address-book',     color: '#f472b6' },
  CONTROL:          { cls: 'fas fa-play',             color: '#34d399' },
  DASHBOARD:        { cls: 'fas fa-gauge-high',       color: '#fb923c' },
  DOCS:             { cls: 'fas fa-file-alt',         color: '#cbd5e1' },
  DOCUMENT_READER:  { cls: 'fas fa-book-open',        color: '#60a5fa' },
  DRIVE:            { cls: 'fas fa-folder-open',      color: '#fbbf24' },
  EXECUTOR:         { cls: 'fas fa-terminal',         color: '#00f3ff' },
  FLOWS:            { cls: 'fas fa-diagram-project',  color: '#a78bfa' },
  HELP:             { cls: 'fas fa-book-open',        color: '#60a5fa' },
  IMAGE_GEN:        { cls: 'fas fa-images',           color: '#f472b6' },
  LISTS:            { cls: 'fas fa-list-check',       color: '#fbbf24' },
  LOGIC:            { cls: 'fas fa-code-branch',      color: '#fbbf24' },
  MAIL:             { cls: 'fas fa-envelope',         color: '#a78bfa' },
  MAP:              { cls: 'fas fa-map-location-dot', color: '#38bdf8' },
  MAPS:             { cls: 'fas fa-map-location-dot', color: '#38bdf8' },
  MEDIA_PLAYER:     { cls: 'fas fa-clapperboard',     color: '#f472b6' },
  MEMORY:           { cls: 'fas fa-brain',            color: '#a78bfa' },
  MERMAID_DIAGRAMS: { cls: 'fas fa-diagram-project',  color: '#a78bfa' },
  MESSENGER:        { cls: 'fas fa-comments',         color: '#38bdf8' },
  MODELS:           { cls: 'fas fa-microchip',        color: '#38bdf8' },
  NETSEARCH:        { cls: 'fas fa-magnifying-glass', color: '#38bdf8' },
  NOTIFICATIONS:    { cls: 'fas fa-bell',             color: '#fbbf24' },
  PACKAGE:          { cls: 'fas fa-box-open',         color: '#fbbf24' },
  PERSONALITY:      { cls: 'fas fa-masks-theater',    color: '#c084fc' },
  QUICK_LINKS:      { cls: 'fas fa-link',             color: '#38bdf8' },
  REMINDER:         { cls: 'fas fa-bell',             color: '#fbbf24' },
  REMOTE_ACCESS:    { cls: 'fas fa-mobile-screen',    color: '#60a5fa' },
  REMOTE_TRIGGERS:  { cls: 'fas fa-satellite-dish',   color: '#38bdf8' },
  SUBFLOW:          { cls: 'fas fa-puzzle-piece',     color: '#a78bfa' },
  SYS_NET:          { cls: 'fas fa-network-wired',    color: '#38bdf8' },
  SYSTEM:           { cls: 'fas fa-gear',             color: '#94a3b8' },
  TEMPLATES:        { cls: 'fas fa-file-alt',         color: '#cbd5e1' },
  TRIGGER:          { cls: 'fas fa-satellite-dish',   color: '#c084fc' },
  USER:             { cls: 'fas fa-microphone',       color: '#34d399' },
  USERS:            { cls: 'fas fa-users',            color: '#c084fc' },
  WEATHER:          { cls: 'fas fa-cloud-sun',        color: '#38bdf8' },
  WEATHER_PRO:      { cls: 'fas fa-cloud-sun',        color: '#38bdf8' },
  WEB:              { cls: 'fas fa-globe',            color: '#38bdf8' },
  WEB_UI:           { cls: 'fas fa-desktop',          color: '#38bdf8' },
  WEBCAM:           { cls: 'fas fa-video',            color: '#f472b6' },
  WEBCAM_PRO:       { cls: 'fas fa-video',            color: '#f472b6' },
};

const ACTION_ICON_MAP = {
  AUDIO__speak:         { cls: 'fas fa-volume-up',         color: '#34d399' },
  AUDIO__play_alarm:    { cls: 'fas fa-bell',              color: '#fbbf24' },
  AUDIO__record_clip:   { cls: 'fas fa-microphone',        color: '#34d399' },
  AUDIO__stop:          { cls: 'fas fa-stop',              color: '#f87171' },
  AUDIO__play_sound:    { cls: 'fas fa-headphones',        color: '#34d399' },
  CONTROL__start:       { cls: 'fas fa-play',              color: '#34d399' },
  TRIGGER__event_bus:   { cls: 'fas fa-satellite-dish',    color: '#c084fc' },
  TRIGGER__metric_watch:{ cls: 'fas fa-chart-column',      color: '#34d399' },
  TRIGGER__cron:        { cls: 'fas fa-clock',             color: '#fbbf24' },
  TRIGGER__interval:    { cls: 'fas fa-rotate',            color: '#60a5fa' },
  TRIGGER__manual:      { cls: 'fas fa-hand-pointer',      color: '#38bdf8' },
  LOGIC__if_else:       { cls: 'fas fa-code-branch',       color: '#fbbf24' },
  LOGIC__switch:        { cls: 'fas fa-shuffle',           color: '#fbbf24' },
  LOGIC__loop:          { cls: 'fas fa-repeat',            color: '#60a5fa' },
  LOGIC__delay:         { cls: 'fas fa-hourglass-half',    color: '#818cf8' },
  LOGIC__timer:         { cls: 'fas fa-stopwatch',         color: '#818cf8' },
  LOGIC__wait_until:    { cls: 'fas fa-bullseye',          color: '#f87171' },
  LOGIC__time_window:   { cls: 'fas fa-calendar-days',     color: '#fbbf24' },
  LOGIC__debounce:      { cls: 'fas fa-shield-halved',     color: '#34d399' },
  LOGIC__set_variable:  { cls: 'fas fa-tag',               color: '#fbbf24' },
  LOGIC__set_global:    { cls: 'fas fa-floppy-disk',       color: '#60a5fa' },
  LOGIC__get_global:    { cls: 'fas fa-folder-open',       color: '#fbbf24' },
  LOGIC__template:      { cls: 'fas fa-note-sticky',       color: '#fbbf24' },
  LOGIC__and_gate:      { cls: 'fas fa-lock',              color: '#fbbf24' },
  LOGIC__or_gate:       { cls: 'fas fa-lock-open',         color: '#34d399' },
  LOGIC__http_request:  { cls: 'fas fa-globe',             color: '#38bdf8' },
  LOGIC__abort:         { cls: 'fas fa-ban',               color: '#f87171' },
  FLOWS__run_flow:      { cls: 'fas fa-diagram-project',   color: '#a78bfa' },
  COMPANION__announce:  { cls: 'fas fa-robot',             color: '#a78bfa' },
  AI__prompt:           { cls: 'fas fa-brain',             color: '#a78bfa' },
  PACKAGE__ensure:      { cls: 'fas fa-box-open',          color: '#fbbf24' },
  USER__ask_input:      { cls: 'fas fa-microphone',        color: '#34d399' },
  SYSTEM__notify:       { cls: 'fas fa-comment-dots',      color: '#34d399' },
  SYSTEM__speak:        { cls: 'fas fa-volume-up',         color: '#34d399' },
};

function sanitizeFromIconMap(rawIcon) {
  const map = typeof window !== 'undefined' ? window.HecosIconMap : null;
  if (!rawIcon) return null;
  const s = String(rawIcon).trim();
  if (!s) return null;
  // Never propagate reserved ⚡ / fa-bolt outside Global Presets
  if (s === '⚡' || /\bfa-bolt\b/i.test(s)) return null;
  if (map && typeof map.toFa === 'function') {
    const cls = map.toFa(s, '');
    if (cls && !/\bfa-bolt\b/i.test(cls)) {
      return { cls, color: map.colorFor(cls, '#94a3b8') };
    }
  }
  if (/\bfa-[a-z0-9-]+/i.test(s)) {
    const cls = /\bfa[srbl]?\s+fa-/i.test(s) ? s : `fas ${s}`;
    const col = map?.colorFor ? map.colorFor(cls, '#94a3b8') : '#94a3b8';
    return { cls, color: col };
  }
  return null;
}

export function getCategoryIconSpec(cat) {
  const key = String(cat || 'GENERAL').toUpperCase();
  if (CATEGORY_ICON_MAP[key]) return CATEGORY_ICON_MAP[key];
  if (MODULE_ICON_MAP[key]) return MODULE_ICON_MAP[key];
  return { cls: 'fas fa-cube', color: '#94a3b8' };
}

export function getActionIconSpec(actionName, fallbackIcon, category) {
  const act = String(actionName || '').trim();
  if (act && ACTION_ICON_MAP[act]) return ACTION_ICON_MAP[act];
  if (act.startsWith('SUBFLOW__')) return MODULE_ICON_MAP.SUBFLOW;
  const prefix = act.includes('__') ? act.split('__')[0].toUpperCase() : '';
  if (prefix && MODULE_ICON_MAP[prefix]) return MODULE_ICON_MAP[prefix];
  const fromRaw = sanitizeFromIconMap(fallbackIcon);
  if (fromRaw) return fromRaw;
  if (category) return getCategoryIconSpec(category);
  return { cls: 'fas fa-terminal', color: '#00f3ff' };
}

export function FlowIcon({ action, icon, category, size, className = '', style = {} }) {
  const spec = action || icon
    ? getActionIconSpec(action, icon, category)
    : getCategoryIconSpec(category);
  return (
    <i
      className={`${spec.cls}${className ? ` ${className}` : ''}`}
      style={{
        color: spec.color,
        width: '1.15em',
        textAlign: 'center',
        flexShrink: 0,
        ...(size ? { fontSize: size } : {}),
        ...style,
      }}
      aria-hidden="true"
    />
  );
}
