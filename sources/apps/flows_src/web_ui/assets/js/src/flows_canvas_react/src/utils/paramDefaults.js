/**
 * Parameter default resolution for Hecos Flows nodes.
 * Uses server-supplied `actionDef.param_defaults` first (extracted from real
 * Python function signatures), then falls back to `default ...` hints in the
 * parameter type description, and finally to neutral type defaults.
 */

export function resolveParamDefault(key, typeDesc, paramDefaults = null) {
  if (paramDefaults && Object.prototype.hasOwnProperty.call(paramDefaults, key)) {
    const v = paramDefaults[key];
    if (v !== undefined && v !== null) {
      return Array.isArray(v) ? [...v] : (typeof v === 'object' ? { ...v } : v);
    }
  }

  const t = String(typeDesc || '').toLowerCase();

  if (t.includes('select:')) {
    const optionsStr = t.split('select:')[1].split(' ')[0];
    const options = optionsStr.split('|');
    return options[0] ?? '';
  }

  if (t.includes('number') || t.includes('integer') || t.includes('seconds')) {
    const m = t.match(/default\s*[:=]?\s*(-?\d+(?:\.\d+)?)/i);
    if (m) return Number(m[1]);
    return 0;
  }

  if (t.includes('bool')) {
    const m = t.match(/default\s*[:=]?\s*(true|false)/i);
    if (m) return m[1].toLowerCase() === 'true';
    return false;
  }

  if (t.includes('dict') || t.includes('object')) return {};
  if (t.includes('list')) return [];
  return '';
}

export function buildDefaultParams(actionDef, existingParams = {}) {
  const result = {};
  if (!actionDef || !actionDef.params) return result;
  const paramDefaults = actionDef.param_defaults || null;

  for (const [key, typeDesc] of Object.entries(actionDef.params)) {
    if (existingParams && existingParams[key] !== undefined && existingParams[key] !== null) {
      result[key] = existingParams[key];
    } else {
      result[key] = resolveParamDefault(key, typeDesc, paramDefaults);
    }
  }
  return result;
}
