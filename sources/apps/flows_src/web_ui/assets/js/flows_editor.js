// ── Init CodeMirror ───────────────────────────────────────────────
function initEditor() {
  const el = document.getElementById('yaml-editor');
  if (!el || typeof CodeMirror === 'undefined') return;
  cmEditor = CodeMirror.fromTextArea(el, {
    mode: 'yaml',
    theme: 'material-darker',
    lineNumbers: true,
    lineWrapping: false,
    indentUnit: 2,
    tabSize: 2,
    extraKeys: { Tab: cm => cm.execCommand('insertSoftTab') },
  });
  cmEditor.on('change', debounce(onYamlChange, 800));
}

// ── YAML editor sync ──────────────────────────────────────────────
function onYamlChange() {
  if (!cmEditor) return;
  const yaml = cmEditor.getValue();
  validateYaml(yaml);
}

async function validateYaml(yaml) {
  const el = document.getElementById('yaml-validation');
  if (!el) return;
  if (!yaml.trim()) { el.className = ''; el.style.display = 'none'; return; }
  try {
    const res = await fetch('/api/flows/validate', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ yaml })
    });
    const d = await res.json();
    if (d.valid) {
      el.className = 'ok'; el.textContent = '✓ Valid';
    } else {
      el.className = 'err'; el.textContent = '✗ ' + d.errors[0];
    }
  } catch { el.className = ''; }
}

function applyYamlToCanvas() {
  if (!cmEditor || typeof jsyaml === 'undefined') return;
  const yaml = cmEditor.getValue();
  try {
    const flow = jsyaml.load(yaml);
    if (flow && typeof flow === 'object') {
      if (flow.id) currentFlowId = flow.id;
      currentFlowData = flow;
      const tlInput = document.getElementById('flow-title');
      if (tlInput && (flow.name || flow.id)) {
        tlInput.value = flow.name || flow.id;
        tlInput.disabled = false;
        if (flow.id) tlInput.title = `ID: ${flow.id}`;
      }
      if (flow.pipeline && typeof renderCanvasFromFlow === 'function') {
        renderCanvasFromFlow(flow);
      }
      ['btn-save', 'btn-palette', 'btn-flow-settings', 'btn-export', 'btn-dry-run'].forEach(id => {
        const btn = document.getElementById(id);
        if (btn) btn.disabled = false;
      });
    }
  } catch (e) { toast('error', 'YAML parse error: ' + e.message); }
}

function formatYaml() {
  if (!cmEditor || typeof jsyaml === 'undefined') return;
  try {
    const parsed = jsyaml.load(cmEditor.getValue());
    cmEditor.setValue(jsyaml.dump(parsed, { indent: 2, lineWidth: -1 }));
  } catch (e) { toast('error', 'Cannot format: invalid YAML'); }
}
// Note: legacy LiteGraph syncCanvasToYaml was removed; canvas <-> YAML sync lives in flows_canvas_shim.js.
