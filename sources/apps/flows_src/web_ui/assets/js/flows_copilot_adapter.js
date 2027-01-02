/**
 * flows_copilot_adapter.js — Connects Hecos Flows Studio to the unified Hecos Copilot Dock.
 * Injects live open YAML, validates returned YAML blocks, and adds "Apply to Canvas" & "Save New" buttons.
 */
(function () {
  'use strict';

  function _getCurrentYaml() {
    try {
      if (window.cmEditor && typeof window.cmEditor.getValue === 'function') {
        return window.cmEditor.getValue() || '';
      }
    } catch (_) {}
    return '';
  }

  function _getActiveFlowId() {
    try {
      if (typeof window._currentFlowId === 'string' && window._currentFlowId) return window._currentFlowId;
      const y = _getCurrentYaml();
      const m = y.match(/^id:\s*["']?([a-zA-Z0-9_-]+)["']?/m);
      return m ? m[1] : '';
    } catch (_) {}
    return '';
  }

  function _applyYamlLocally(yamlText) {
    if (!yamlText) return false;
    try {
      if (window.cmEditor && typeof window.cmEditor.setValue === 'function') {
        window.cmEditor.setValue(yamlText);
      }
      if (typeof window.applyYamlToCanvas === 'function') {
        window.applyYamlToCanvas();
      }
      if (typeof window.toast === 'function') {
        window.toast('success', 'YAML applied to Canvas from Copilot.');
      }
      return true;
    } catch (e) {
      if (typeof window.toast === 'function') window.toast('error', 'Failed to apply YAML: ' + e.message);
      return false;
    }
  }

  async function _saveAsNewFlow(yamlText) {
    try {
      const res = await fetch('/api/flows/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ yaml: yamlText, async_sync: true }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Could not save flow');
      }
      if (typeof window.loadFlowsList === 'function') window.loadFlowsList();
      if (typeof window.toast === 'function') {
        window.toast('success', `Saved flow '${data.id || 'new'}'!`);
      } else {
        window.HecosCopilot?.appendSystemNotice(`<span style="color:#6ee7b7;"><i class="fas fa-check"></i> Saved flow <strong>${window.HecosCopilotMarkdown.escapeHtml(data.id || '')}</strong></span>`);
      }
    } catch (e) {
      if (typeof window.toast === 'function') window.toast('error', e.message);
      else window.HecosCopilot?.appendSystemNotice(`<span style="color:#fca5a5;">Save error: ${window.HecosCopilotMarkdown.escapeHtml(e.message)}</span>`);
    }
  }

  const flowsAdapter = {
    chatEndpoint: '/api/flows/copilot/chat',
    greeting: '<i class="fas fa-project-diagram" style="color:#06b6d4;"></i> <strong>Flows Copilot</strong> ready. Pick a dedicated Global Preset above (e.g. Gemini for YAML design while your main Chat deck stays on Qwen).',
    quickChips: [
      { label: 'New Flow', icon: 'fa-wand-magic-sparkles', prompt: 'Create a new flow starting with CONTROL__start that watches RAM >= 80% and announces a warning (force_speak: false).' },
      { label: 'Explain', icon: 'fa-circle-info', prompt: 'Explain what the currently open flow does step by step.' },
      { label: 'Find Bugs', icon: 'fa-bug', prompt: 'Inspect the currently open flow YAML for missing CONTROL__start, invalid params, or logic bugs.' },
      { label: 'Optimize', icon: 'fa-gauge-high', prompt: 'Suggest clean optimizations for the currently open flow and output the updated YAML.' },
    ],

    buildRequestPayload() {
      return {
        current_yaml: _getCurrentYaml(),
        active_flow_id: _getActiveFlowId(),
        last_error: window._lastFlowError || '',
      };
    },

    codeBlockActions(lang, code, meta) {
      if (lang !== 'yaml' && lang !== 'yml') return [];
      const nodes = [];

      // Real server-side validation badge (if provided)
      const valList = meta && Array.isArray(meta.yaml_validation) ? meta.yaml_validation : [];
      if (valList.length > 0) {
        const v = valList[0];
        const badge = document.createElement('span');
        badge.className = `hcd-code-valid ${v.valid ? 'is-ok' : 'is-err'}`;
        badge.textContent = v.valid ? 'VALID' : 'CHECK YAML';
        badge.title = v.valid ? 'Passed Flows YAML validator' : (v.errors || []).join('\n');
        nodes.push(badge);
      }

      const applyBtn = document.createElement('button');
      applyBtn.type = 'button';
      applyBtn.className = 'hcd-code-btn is-primary';
      applyBtn.innerHTML = '<i class="fas fa-arrow-turn-down"></i> Apply to Canvas';
      applyBtn.title = 'Load this YAML directly into the Flows editor & ReactFlow canvas';
      applyBtn.onclick = () => {
        if (!_applyYamlLocally(code)) {
          // If triggered from standalone pop-out (/copilot), push via BroadcastChannel to open /flows tab
          window.HecosCopilot?.broadcastAdapterEvent?.('flows', 'apply_yaml', { yaml: code });
        }
      };
      nodes.push(applyBtn);

      const saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'hcd-code-btn';
      saveBtn.innerHTML = '<i class="fas fa-save"></i> Save';
      saveBtn.title = 'Save this YAML directly to workspace/flows/';
      saveBtn.onclick = () => _saveAsNewFlow(code);
      nodes.push(saveBtn);

      return nodes;
    },

    onBroadcast(payload) {
      if (payload && payload.event === 'apply_yaml' && payload.data && payload.data.yaml) {
        _applyYamlLocally(payload.data.yaml);
      }
    },
  };

  function _showCopilotInputPrompt(ev, buildPromptCard) {
    try {
      if (window.HecosCopilot && typeof window.HecosCopilot.open === 'function') {
        window.HecosCopilot.open();
      }
      const box = document.getElementById('hcd-messages');
      if (!box) return null;
      const factory = typeof buildPromptCard === 'function' ? buildPromptCard : window.flowsBuildInputPromptCard;
      if (typeof factory !== 'function') return null;
      const built = factory({ label: `Flow Input (${ev.flow_id || 'flow'}):`, extraClass: 'is-copilot-card' });
      built.card.style.margin = '8px 4px';
      box.appendChild(built.card);
      box.scrollTop = box.scrollHeight;
      return built.inputField;
    } catch (e) {
      console.warn('[Flows.Copilot] Could not render input prompt:', e);
      return null;
    }
  }
  window.flowsCopilotShowInputPrompt = _showCopilotInputPrompt;

  function _register() {
    if (window.HecosCopilot) {
      window.HecosCopilot.registerAdapter('flows', flowsAdapter);
    }
  }

  _register();
  document.addEventListener('DOMContentLoaded', () => {
    _register();
    if (window.HecosCopilot) {
      window.HecosCopilot.init({
        initialContext: 'flows',
        defaultOpen: false, // Closed by default on /flows; remembers last state
      });
    }
  });
})();
