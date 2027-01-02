import React, { useState, useEffect, useMemo } from 'react';

const OPS = [
  { value: '==', label: '==' },
  { value: '!=', label: '!=' },
  { value: '>', label: '>' },
  { value: '<', label: '<' },
  { value: '>=', label: '>=' },
  { value: '<=', label: '<=' },
  { value: 'contains', label: 'contains' },
  { value: 'not_contains', label: 'not contains' },
  { value: 'in', label: 'in list' },
  { value: 'not_in', label: 'not in list' },
  { value: 'is_empty', label: 'is empty' },
  { value: 'is_not_empty', label: 'is not empty' },
];

const EMPTY_CLAUSE = () => ({ v1: '', op: '==', v2: '', join: 'and', ci: false });

function _unescapeQuoted(s) {
  return String(s || '').replace(/\\'/g, "'").replace(/\\"/g, '"');
}

function _stripOuterQuotes(s) {
  const t = String(s || '').trim();
  if ((t.startsWith("'") && t.endsWith("'")) || (t.startsWith('"') && t.endsWith('"'))) {
    return _unescapeQuoted(t.slice(1, -1));
  }
  return t;
}

/** Split an expression on top-level `and` / `or` outside quotes and parentheses. */
function _splitTopLevelLogical(expr) {
  const parts = [];
  let depth = 0;
  let quote = null;
  let start = 0;
  let nextJoin = 'and';
  const s = String(expr || '');

  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quote) {
      if (ch === '\\') { i++; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') { quote = ch; continue; }
    if (ch === '(' || ch === '[') { depth++; continue; }
    if (ch === ')' || ch === ']') { depth = Math.max(0, depth - 1); continue; }
    if (depth === 0) {
      const rest = s.slice(i);
      const m = rest.match(/^\s+(and|or)\s+/i);
      if (m) {
        const chunk = s.slice(start, i).trim();
        if (chunk) parts.push({ raw: chunk, join: nextJoin });
        nextJoin = m[1].toLowerCase();
        i += m[0].length - 1;
        start = i + 1;
      }
    }
  }
  const tail = s.slice(start).trim();
  if (tail) parts.push({ raw: tail, join: nextJoin });
  return parts;
}

/** Parse one Jinja2 clause back into { v1, op, v2, join, ci } or null if too complex. */
function _parseSingleClause(raw, join) {
  let s = String(raw || '').trim();
  if (!s) return null;

  // Check if followed by `and var != ''` (is_not_empty pattern handled before split)
  // Pattern 1: 'word' (not)? in (var | default('') | string | lower)
  const mContains = s.match(/^(['"])((?:\\.|(?!\1).)*)\1\s+(not\s+in|in)\s+\(\s*([a-zA-Z_][\w.]*)(.*)\)$/i);
  if (mContains) {
    const filters = mContains[5] || '';
    const ci = /\|\s*lower\b/i.test(filters);
    const isNeg = /^not\s+in$/i.test(mContains[3]);
    return {
      v1: mContains[4].trim(),
      op: isNeg ? 'not_contains' : 'contains',
      v2: _unescapeQuoted(mContains[2]),
      join,
      ci,
    };
  }

  // Pattern 2: var (not)? in ['a', 'b', ...]
  const mList = s.match(/^([a-zA-Z_][\w.]*)\s+(not\s+in|in)\s+\[(.*)\]$/i);
  if (mList) {
    const items = mList[3]
      .split(',')
      .map(x => _stripOuterQuotes(x))
      .filter(Boolean);
    return {
      v1: mList[1].trim(),
      op: /^not\s+in$/i.test(mList[2]) ? 'not_in' : 'in',
      v2: items.join(', '),
      join,
      ci: false,
    };
  }

  // Pattern 3: not var
  const mEmpty = s.match(/^not\s+([a-zA-Z_][\w.]*)$/i);
  if (mEmpty) {
    return { v1: mEmpty[1].trim(), op: 'is_empty', v2: '', join, ci: false };
  }

  // Pattern 4: var is defined
  const mDefined = s.match(/^([a-zA-Z_][\w.]*)\s+is\s+defined$/i);
  if (mDefined) {
    return { v1: mDefined[1].trim(), op: 'is_not_empty', v2: '', join, ci: false };
  }

  // Pattern 5: var (==|!=|>=|<=|>|<) value
  const mCmp = s.match(/^([a-zA-Z_][\w.]*)\s*(==|!=|>=|<=|>|<)\s*(.+)$/);
  if (mCmp) {
    return {
      v1: mCmp[1].trim(),
      op: mCmp[2],
      v2: _stripOuterQuotes(mCmp[3]),
      join,
      ci: false,
    };
  }

  return null;
}

/** Parse a full expression into visual clauses. Returns { clauses, unparsed }. */
function parseExpressionToClauses(expr) {
  const s = String(expr || '').trim();
  if (!s) return { clauses: [EMPTY_CLAUSE()], unparsed: false };

  const tokens = _splitTopLevelLogical(s);
  const clauses = [];
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    // Merge `var is defined` + `and var != ''` back into `is_not_empty`
    const mDef = tok.raw.match(/^([a-zA-Z_][\w.]*)\s+is\s+defined$/i);
    if (mDef && i + 1 < tokens.length && tokens[i + 1].join === 'and') {
      const mNe = tokens[i + 1].raw.match(new RegExp(`^${mDef[1].replace(/\./g, '\\.')}\\s*!=\\s*['"]{2}$`));
      if (mNe) {
        clauses.push({ v1: mDef[1], op: 'is_not_empty', v2: '', join: tok.join, ci: false });
        i++;
        continue;
      }
    }
    const parsed = _parseSingleClause(tok.raw, tok.join);
    if (!parsed) return { clauses: [EMPTY_CLAUSE()], unparsed: true };
    clauses.push(parsed);
  }
  return {
    clauses: clauses.length ? clauses : [EMPTY_CLAUSE()],
    unparsed: false,
  };
}

function formatClause(c) {
  const v1 = (c.v1 || '').trim();
  if (!v1) return '';
  if (c.op === 'is_empty') return `not ${v1}`;
  if (c.op === 'is_not_empty') return `${v1} is defined and ${v1} != ''`;

  const rawV2 = String(c.v2 ?? '').trim();
  if (!rawV2) return '';
  let rhs = rawV2;
  if (c.op === 'in' || c.op === 'not_in') {
    const items = rawV2.split(',').map(s => s.trim()).filter(Boolean).map(s => (isNaN(Number(s)) ? `'${s.replace(/'/g, "\\'")}'` : s));
    rhs = `[${items.join(', ')}]`;
    return c.op === 'in' ? `${v1} in ${rhs}` : `${v1} not in ${rhs}`;
  }
  if (c.op === 'contains' || c.op === 'not_contains') {
    const needle = c.ci ? rawV2.toLowerCase() : rawV2;
    rhs = `'${needle.replace(/'/g, "\\'")}'`;
    const target = c.ci ? `(${v1} | default('') | string | lower)` : `(${v1}|string)`;
    return c.op === 'contains' ? `${rhs} in ${target}` : `${rhs} not in ${target}`;
  }
  if (rawV2 && isNaN(Number(rawV2)) && rawV2 !== 'true' && rawV2 !== 'false' && rawV2 !== 'True' && rawV2 !== 'False') {
    rhs = `'${rawV2.replace(/'/g, "\\'")}'`;
  }
  return `${v1} ${c.op} ${rhs}`;
}

export default function LogicBuilderField({ value, onChange, allVariables }) {
  const initial = useMemo(() => parseExpressionToClauses(value), []);
  const [clauses, setClauses] = useState(initial.clauses);
  const [unparsed, setUnparsed] = useState(initial.unparsed);
  const [lastEmitted, setLastEmitted] = useState(String(value ?? ''));

  // Sync visual rows whenever `value` changes externally (e.g. opening another node or editing raw box)
  useEffect(() => {
    const str = String(value ?? '');
    if (str === lastEmitted) return;
    const res = parseExpressionToClauses(str);
    setClauses(res.clauses);
    setUnparsed(res.unparsed);
    setLastEmitted(str);
  }, [value, lastEmitted]);

  const varOptions = useMemo(() => {
    const parsedVars = clauses.map(c => (c.v1 || '').trim()).filter(Boolean);
    return Array.from(new Set([
      ...(allVariables || []),
      ...parsedVars,
      'trigger.topic',
      'trigger.payload.label',
      'trigger.payload.text',
      'trigger.payload.category_hint',
      'trigger.payload.current_value',
      'trigger.payload.score',
    ])).sort();
  }, [allVariables, clauses]);

  const applyClauses = (next) => {
    setClauses(next);
    setUnparsed(false);
    const parts = [];
    next.forEach((c) => {
      const expr = formatClause(c);
      if (!expr) return;
      if (parts.length > 0) parts.push(c.join === 'or' ? 'or' : 'and');
      parts.push(expr);
    });
    const out = parts.join(' ');
    if (parts.length > 0) {
      setLastEmitted(out);
      onChange(out);
    }
  };

  const updateClause = (idx, patch) => {
    const next = clauses.map((c, i) => (i === idx ? { ...c, ...patch } : c));
    applyClauses(next);
  };

  const addClause = (joinType = 'and') => {
    // Inherit variable + case-insensitive flag from last row for rapid keyword entry
    const prev = clauses[clauses.length - 1] || EMPTY_CLAUSE();
    const added = {
      ...EMPTY_CLAUSE(),
      v1: prev.v1 || '',
      op: prev.op === 'contains' || prev.op === 'not_contains' ? prev.op : '==',
      ci: Boolean(prev.ci),
      join: joinType,
    };
    const next = [...clauses, added];
    setClauses(next);
    // Do not overwrite expression until user types a value for the new row
  };

  const removeClause = (idx) => {
    const next = clauses.filter((_, i) => i !== idx);
    if (next.length === 0) {
      setClauses([EMPTY_CLAUSE()]);
      setLastEmitted('');
      onChange('');
      return;
    }
    applyClauses(next);
  };

  return (
    <div className="hc-field" style={{ marginBottom: 10 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 5 }}>
        <label style={{ color: 'var(--accent)', fontWeight: 'bold', marginBottom: 0 }}>
          <i className="fas fa-magic" style={{ marginRight: 6 }} /> Logic Builder
        </label>
        <div style={{ display: 'flex', gap: 4 }}>
          <button
            type="button"
            onClick={() => addClause('and')}
            style={{
              fontSize: '0.6rem', padding: '2px 7px', borderRadius: 4, cursor: 'pointer',
              background: 'rgba(56,189,248,0.14)', border: '1px solid rgba(56,189,248,0.4)', color: '#7dd3fc',
            }}
          >+ AND</button>
          <button
            type="button"
            onClick={() => addClause('or')}
            style={{
              fontSize: '0.6rem', padding: '2px 7px', borderRadius: 4, cursor: 'pointer',
              background: 'rgba(245,158,11,0.14)', border: '1px solid rgba(245,158,11,0.4)', color: '#fcd34d',
            }}
          >+ OR</button>
        </div>
      </div>

      {unparsed && (
        <div style={{
          fontSize: '0.64rem', color: '#fcd34d', marginBottom: 6,
          padding: '5px 8px', borderRadius: 5,
          background: 'rgba(245,158,11,0.1)', border: '1px solid rgba(245,158,11,0.3)',
        }}>
          <i className="fas fa-code" style={{ marginRight: 5 }} />
          Custom expression detected — edit it directly below, or fill the rows above to replace it.
        </div>
      )}

      <div style={{
        display: 'flex', flexDirection: 'column', gap: 6,
        padding: 10, background: 'rgba(0, 212, 255, 0.05)',
        border: '1px solid rgba(0, 212, 255, 0.2)', borderRadius: 6, marginBottom: 8,
      }}>
        {clauses.map((c, idx) => (
          <div key={idx} style={{ display: 'flex', gap: 5, alignItems: 'center', flexWrap: 'wrap' }}>
            {idx > 0 && (
              <select
                style={{ width: 56, fontSize: '0.65rem', padding: '3px 4px', fontWeight: 700 }}
                value={c.join}
                onChange={e => updateClause(idx, { join: e.target.value })}
              >
                <option value="and">AND</option>
                <option value="or">OR</option>
              </select>
            )}
            <select
              style={{ flex: 2, minWidth: 90 }}
              value={c.v1}
              onChange={e => updateClause(idx, { v1: e.target.value })}
            >
              <option value="">— Variable / Trigger —</option>
              {varOptions.map(v => <option key={v} value={v}>{v}</option>)}
            </select>
            <select
              style={{ flex: 1.2, minWidth: 74 }}
              value={c.op}
              onChange={e => updateClause(idx, { op: e.target.value })}
            >
              {OPS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
            {c.op !== 'is_empty' && c.op !== 'is_not_empty' && (
              <input
                type="text"
                style={{ flex: 1.8, minWidth: 70 }}
                value={c.v2}
                onChange={e => updateClause(idx, { v2: e.target.value })}
                placeholder={c.op === 'in' || c.op === 'not_in' ? 'a, b, c' : 'Value…'}
              />
            )}
            {(c.op === 'contains' || c.op === 'not_contains') && (
              <button
                type="button"
                title={c.ci ? 'Case-insensitive ON (ignores upper/lower case)' : 'Case-sensitive (click to ignore case)'}
                onClick={() => updateClause(idx, { ci: !c.ci })}
                style={{
                  fontSize: '0.62rem', padding: '3px 5px', borderRadius: 4, cursor: 'pointer',
                  fontFamily: 'monospace', fontWeight: 700,
                  background: c.ci ? 'rgba(0,212,255,0.22)' : 'rgba(255,255,255,0.06)',
                  border: `1px solid ${c.ci ? '#00d4ff' : 'rgba(255,255,255,0.18)'}`,
                  color: c.ci ? '#7dd3fc' : 'rgba(255,255,255,0.45)',
                }}
              >Aa</button>
            )}
            {clauses.length > 1 && (
              <button
                type="button"
                onClick={() => removeClause(idx)}
                style={{ background: 'none', border: 'none', color: '#ef4444', cursor: 'pointer', padding: '0 4px' }}
                title="Remove condition"
              >
                <i className="fas fa-times" />
              </button>
            )}
          </div>
        ))}
      </div>

      <label style={{ fontSize: '0.72rem', opacity: 0.8 }}>Generated Expression (Editable)</label>
      <input
        type="text"
        value={value ?? ''}
        onChange={e => onChange(e.target.value)}
        placeholder="e.g. temp > 25 and trigger.payload.label == 'dog'"
        style={{ fontFamily: 'monospace' }}
      />
    </div>
  );
}
