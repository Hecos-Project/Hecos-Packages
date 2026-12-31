import React, { useEffect, useMemo, useState } from 'react';

const DEFAULT_OPERATORS = [
  { value: 'equals', label: 'equals (==)' },
  { value: 'contains', label: 'contains' },
  { value: 'not_contains', label: 'not contains' },
  { value: 'gte', label: '>= (gte)' },
  { value: 'lte', label: '<= (lte)' },
  { value: 'gt', label: '> (gt)' },
  { value: 'lt', label: '< (lt)' },
];

const CUSTOM_SENTINEL = '__custom__';

// Module-level cache so opening multiple TRIGGER__event_bus nodes is instant.
let _catalogCache = null;
let _catalogPromise = null;

function fetchEventsCatalog() {
  if (_catalogCache) return Promise.resolve(_catalogCache);
  if (!_catalogPromise) {
    _catalogPromise = fetch('/api/flows/events/catalog')
      .then((r) => r.json())
      .then((data) => {
        if (data && data.ok && Array.isArray(data.events)) {
          _catalogCache = {
            events: data.events,
            operators: Array.isArray(data.operators) && data.operators.length > 0
              ? data.operators
              : DEFAULT_OPERATORS,
          };
          return _catalogCache;
        }
        return { events: [], operators: DEFAULT_OPERATORS };
      })
      .catch(() => {
        _catalogPromise = null;
        return { events: [], operators: DEFAULT_OPERATORS };
      });
  }
  return _catalogPromise;
}

export default function EventBusTriggerField({ params, setParam }) {
  const [events, setEvents] = useState(_catalogCache?.events || []);
  const [operators, setOperators] = useState(_catalogCache?.operators || DEFAULT_OPERATORS);
  const [loading, setLoading] = useState(!_catalogCache);
  const [search, setSearch] = useState('');
  const [customTopicMode, setCustomTopicMode] = useState(false);
  const [customFieldMode, setCustomFieldMode] = useState(false);

  const topic = String(params?.topic || '');
  const matchField = String(params?.match_field || '');
  const matchOperator = String(params?.match_operator || 'contains');
  const matchValue = String(params?.match_value ?? '');

  useEffect(() => {
    let active = true;
    fetchEventsCatalog().then((res) => {
      if (!active) return;
      setEvents(res.events || []);
      setOperators(res.operators || DEFAULT_OPERATORS);
      setLoading(false);
    });
    return () => { active = false; };
  }, []);

  const selectedEvent = useMemo(
    () => events.find((e) => e.id === topic) || null,
    [events, topic]
  );

  // If the current topic isn't in the fetched catalog (and isn't empty), allow editing it directly
  useEffect(() => {
    if (!loading && topic && !selectedEvent) {
      setCustomTopicMode(true);
    }
  }, [loading, topic, selectedEvent]);

  const groupedEvents = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = q
      ? events.filter((e) =>
          e.id.toLowerCase().includes(q) ||
          (e.label || '').toLowerCase().includes(q) ||
          (e.category_label || '').toLowerCase().includes(q)
        )
      : events;
    const groups = new Map();
    for (const ev of filtered) {
      const key = ev.category_label || ev.category || 'Other';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(ev);
    }
    return Array.from(groups.entries());
  }, [events, search]);

  const payloadFields = selectedEvent?.payload_fields || [];

  useEffect(() => {
    if (!loading && matchField && payloadFields.length > 0 && !payloadFields.includes(matchField)) {
      setCustomFieldMode(true);
    } else if (!matchField || payloadFields.includes(matchField)) {
      setCustomFieldMode(false);
    }
  }, [loading, matchField, payloadFields]);

  const suggestedValues = useMemo(() => {
    if (!selectedEvent || !matchField) return [];
    const map = selectedEvent.suggested_values || {};
    return Array.isArray(map[matchField]) ? map[matchField] : [];
  }, [selectedEvent, matchField]);

  const datalistId = useMemo(
    () => `hc-ev-values-${(topic || 'any').replace(/[^a-zA-Z0-9_-]/g, '_')}-${(matchField || 'any').replace(/[^a-zA-Z0-9_-]/g, '_')}`,
    [topic, matchField]
  );

  const handleTopicSelect = (val) => {
    if (val === CUSTOM_SENTINEL) {
      setCustomTopicMode(true);
      return;
    }
    setCustomTopicMode(false);
    setParam('topic', val);
    // Reset field/value only if the previous field isn't valid on the newly selected topic
    const nextEv = events.find((e) => e.id === val);
    if (nextEv && Array.isArray(nextEv.payload_fields)) {
      if (matchField && !nextEv.payload_fields.includes(matchField)) {
        setParam('match_field', nextEv.payload_fields[0] || '');
      }
    }
  };

  const handleFieldSelect = (val) => {
    if (val === CUSTOM_SENTINEL) {
      setCustomFieldMode(true);
      return;
    }
    setCustomFieldMode(false);
    setParam('match_field', val);
  };

  const handleRefresh = () => {
    _catalogCache = null;
    _catalogPromise = null;
    setLoading(true);
    fetchEventsCatalog().then((res) => {
      setEvents(res.events || []);
      setOperators(res.operators || DEFAULT_OPERATORS);
      setLoading(false);
    });
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {/* ── Topic selector ── */}
      <div className="hc-field">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 2 }}>
          <label style={{ marginBottom: 0 }}>Event Topic</label>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <button
              type="button"
              onClick={() => setCustomTopicMode((v) => !v)}
              style={{
                background: 'none', border: 'none', padding: 0, cursor: 'pointer',
                fontSize: '0.6rem', color: 'rgba(56,189,248,0.85)',
              }}
              title="Toggle between catalog dropdown and manual topic input"
            >
              {customTopicMode ? 'Pick from catalog' : 'Custom topic'}
            </button>
            <button
              type="button"
              onClick={handleRefresh}
              style={{
                background: 'none', border: 'none', padding: 0, cursor: 'pointer',
                fontSize: '0.6rem', color: 'rgba(255,255,255,0.45)',
              }}
              title="Reload live Event Bus catalog"
            >
              <i className={`fas fa-rotate-right${loading ? ' fa-spin' : ''}`} />
            </button>
          </div>
        </div>

        {!customTopicMode && (
          <>
            {events.length > 10 && (
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter topics (e.g. audio, dog, vision, pose)…"
                style={{ marginBottom: 4, fontSize: '0.66rem', padding: '4px 8px' }}
              />
            )}
            <select
              value={selectedEvent ? topic : ''}
              onChange={(e) => handleTopicSelect(e.target.value)}
              disabled={loading}
            >
              <option value="">{loading ? 'Loading Event Bus catalog…' : '— Select Event Topic —'}</option>
              {groupedEvents.map(([catLabel, items]) => (
                <optgroup key={catLabel} label={catLabel}>
                  {items.map((ev) => (
                    <option key={ev.id} value={ev.id}>
                      {ev.label ? `${ev.label} (${ev.id})` : ev.id}
                    </option>
                  ))}
                </optgroup>
              ))}
              <option value={CUSTOM_SENTINEL}>✎ Custom topic…</option>
            </select>
          </>
        )}

        {customTopicMode && (
          <input
            type="text"
            value={topic}
            onChange={(e) => setParam('topic', e.target.value)}
            placeholder="e.g. audio.sound.classified"
          />
        )}

        {selectedEvent && (
          <div style={{
            fontSize: '0.6rem',
            color: 'rgba(255,255,255,0.45)',
            lineHeight: 1.35,
            marginTop: 2,
          }}>
            {selectedEvent.description}
          </div>
        )}
      </div>

      {/* ── Match Field selector ── */}
      <div className="hc-field">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 2 }}>
          <label style={{ marginBottom: 0 }}>Match Field</label>
          {payloadFields.length > 0 && (
            <button
              type="button"
              onClick={() => setCustomFieldMode((v) => !v)}
              style={{
                background: 'none', border: 'none', padding: 0, cursor: 'pointer',
                fontSize: '0.6rem', color: 'rgba(56,189,248,0.85)',
              }}
            >
              {customFieldMode ? 'Pick from fields' : 'Custom field'}
            </button>
          )}
        </div>

        {!customFieldMode && payloadFields.length > 0 ? (
          <select
            value={payloadFields.includes(matchField) ? matchField : ''}
            onChange={(e) => handleFieldSelect(e.target.value)}
          >
            <option value="">— Any event (no field filter) —</option>
            {payloadFields.map((f) => (
              <option key={f} value={f}>{f}</option>
            ))}
            <option value={CUSTOM_SENTINEL}>✎ Custom field…</option>
          </select>
        ) : (
          <input
            type="text"
            value={matchField}
            onChange={(e) => setParam('match_field', e.target.value)}
            placeholder={payloadFields.length ? payloadFields.join(', ') : 'e.g. category_hint or label'}
          />
        )}
      </div>

      {/* ── Operator selector ── */}
      <div className="hc-field">
        <label>Match Operator</label>
        <select
          value={matchOperator || 'contains'}
          onChange={(e) => setParam('match_operator', e.target.value)}
        >
          {operators.map((op) => (
            <option key={op.value} value={op.value}>{op.label}</option>
          ))}
        </select>
      </div>

      {/* ── Match Value input + datalist suggestions ── */}
      <div className="hc-field">
        <label>Match Value <span style={{ opacity: 0.4, fontSize: '0.58rem' }}>CSV or threshold</span></label>
        <input
          type="text"
          list={suggestedValues.length > 0 ? datalistId : undefined}
          value={matchValue}
          onChange={(e) => setParam('match_value', e.target.value)}
          placeholder={suggestedValues.length > 0 ? `e.g. ${suggestedValues[0]}` : 'e.g. dog_bark or 0.5'}
        />
        {suggestedValues.length > 0 && (
          <>
            <datalist id={datalistId}>
              {suggestedValues.map((sv) => <option key={sv} value={sv} />)}
            </datalist>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 4 }}>
              {suggestedValues.map((sv) => {
                const active = matchValue.trim().toLowerCase() === String(sv).toLowerCase();
                return (
                  <button
                    key={sv}
                    type="button"
                    onClick={() => setParam('match_value', sv)}
                    style={{
                      fontSize: '0.58rem',
                      padding: '2px 7px',
                      borderRadius: 999,
                      cursor: 'pointer',
                      border: `1px solid ${active ? '#38bdf8' : 'rgba(255,255,255,0.14)'}`,
                      background: active ? 'rgba(56,189,248,0.2)' : 'rgba(255,255,255,0.04)',
                      color: active ? '#e0f2fe' : 'rgba(255,255,255,0.55)',
                    }}
                  >
                    {sv}
                  </button>
                );
              })}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
