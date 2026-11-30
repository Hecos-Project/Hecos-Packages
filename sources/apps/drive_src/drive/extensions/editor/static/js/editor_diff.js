/**
 * editor_diff.js
 * Git status tracking, LCS line diff, inline gutter/line decorations,
 * per-hunk Accept/Revert toolbar actions, and Side-by-Side DiffEditor for Hecos IDE.
 */

let diffEditor = null;
let diffViewActive = false;
let gitStatuses = Object.create(null); // normLowerPath -> 'M'|'U'|'A'|'D'|'R'
let _lastGitStatusesJson = '';
let _diffDebounceTimer = null;

function _getFileGitStatus(filePath) {
  const k = _normLower(filePath);
  if (gitStatuses[k]) return gitStatuses[k];
  const tab = openTabs.get(_normPath(filePath));
  return (tab && tab.gitStatus) || '';
}

function _getDirGitStatus(dirPath) {
  const prefix = _normLower(dirPath).replace(/\/$/, '') + '/';
  let rank = 0;
  let best = '';
  const prio = { M: 5, D: 4, R: 3, A: 2, U: 1 };
  for (const [k, code] of Object.entries(gitStatuses)) {
    if (k.startsWith(prefix)) {
      const r = prio[code] || 0;
      if (r > rank) {
        rank = r;
        best = code;
      }
    }
  }
  return best;
}

function _setGitStatuses(statusMap) {
  const next = Object.create(null);
  if (statusMap && typeof statusMap === 'object') {
    for (const [k, v] of Object.entries(statusMap)) {
      if (k && v) next[_normLower(k)] = String(v);
    }
  }
  const serialized = JSON.stringify(Object.entries(next).sort());
  const changed = serialized !== _lastGitStatusesJson;
  gitStatuses = next;
  _lastGitStatusesJson = serialized;
  return changed;
}

function _computeLineDiff(baseText, curText) {
  const aAll = String(baseText ?? '').replace(/\r\n/g, '\n').split('\n');
  const bAll = String(curText ?? '').replace(/\r\n/g, '\n').split('\n');
  const aLen = aAll.length;
  const bLen = bAll.length;

  let p = 0;
  while (p < aLen && p < bLen && aAll[p] === bAll[p]) p++;
  let s = 0;
  while (s < (aLen - p) && s < (bLen - p) && aAll[aLen - 1 - s] === bAll[bLen - 1 - s]) s++;

  const aMid = aAll.slice(p, aLen - s);
  const bMid = bAll.slice(p, bLen - s);
  const m = aMid.length;
  const n = bMid.length;

  const addedLines = [];
  const modifiedLines = [];
  const deletedAfter = [];
  const hunks = [];

  if (m === 0 && n === 0) {
    return { addedLines, modifiedLines, deletedAfter, hunks };
  }
  if (m === 0) {
    for (let j = 0; j < n; j++) addedLines.push(p + j + 1);
    hunks.push({
      kind: 'add',
      baseStart: p + 1,
      baseEnd: p,
      curStart: p + 1,
      curEnd: p + n,
      insertAfterLine: p,
      anchorLine: p + 1,
    });
    return { addedLines, modifiedLines, deletedAfter, hunks };
  }
  if (n === 0) {
    const anchor = Math.max(1, p);
    deletedAfter.push({ line: anchor, count: m });
    hunks.push({
      kind: 'del',
      baseStart: p + 1,
      baseEnd: p + m,
      curStart: p + 1,
      curEnd: p,
      insertAfterLine: p,
      anchorLine: anchor,
    });
    return { addedLines, modifiedLines, deletedAfter, hunks };
  }

  // Fallback for giant diffs so typing never stalls UI
  if (m * n > 240000) {
    const pairCount = Math.min(m, n);
    for (let k = 0; k < pairCount; k++) modifiedLines.push(p + k + 1);
    for (let k = pairCount; k < n; k++) addedLines.push(p + k + 1);
    hunks.push({
      kind: pairCount > 0 ? 'mod' : (n > 0 ? 'add' : 'del'),
      baseStart: p + 1,
      baseEnd: p + m,
      curStart: p + 1,
      curEnd: p + n,
      insertAfterLine: p,
      anchorLine: Math.max(1, p + (n > 0 ? 1 : 0)),
    });
    return { addedLines, modifiedLines, deletedAfter, hunks };
  }

  // Standard LCS DP table
  const dp = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (aMid[i] === bMid[j]) dp[i][j] = dp[i + 1][j + 1] + 1;
      else dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
    }
  }

  const matches = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (aMid[i] === bMid[j]) {
      matches.push([i, j]);
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      i++;
    } else {
      j++;
    }
  }
  matches.push([m, n]);

  let prevA = 0;
  let prevB = 0;
  for (const [mi, mj] of matches) {
    const delCount = mi - prevA;
    const insCount = mj - prevB;
    if (delCount > 0 || insCount > 0) {
      const baseStart = p + prevA + 1;
      const baseEnd = p + mi;
      const curStart = p + prevB + 1;
      const curEnd = p + mj;
      if (delCount > 0 && insCount > 0) {
        const modCount = Math.min(delCount, insCount);
        for (let k = 0; k < modCount; k++) modifiedLines.push(p + prevB + k + 1);
        for (let k = modCount; k < insCount; k++) addedLines.push(p + prevB + k + 1);
        hunks.push({ kind: 'mod', baseStart, baseEnd, curStart, curEnd, insertAfterLine: p + prevB, anchorLine: curStart });
      } else if (insCount > 0) {
        for (let k = 0; k < insCount; k++) addedLines.push(p + prevB + k + 1);
        hunks.push({ kind: 'add', baseStart, baseEnd: baseStart - 1, curStart, curEnd, insertAfterLine: p + prevB, anchorLine: curStart });
      } else {
        const insAfter = p + prevB;
        const anchor = Math.max(1, insAfter);
        deletedAfter.push({ line: anchor, count: delCount });
        hunks.push({ kind: 'del', baseStart, baseEnd, curStart, curEnd: curStart - 1, insertAfterLine: insAfter, anchorLine: anchor });
      }
    }
    prevA = mi + 1;
    prevB = mj + 1;
  }

  return { addedLines, modifiedLines, deletedAfter, hunks };
}

function _getCompareBase(tab) {
  if (!tab || !tab.model) return { text: null, source: '', label: '' };
  const curText = tab.model.getValue();
  if (typeof tab.baseContent === 'string') {
    return { text: tab.baseContent, source: 'git', label: tab.baseLabel || 'HEAD' };
  }
  if (typeof tab.sessionBaseContent === 'string' && tab.sessionBaseContent !== curText) {
    return { text: tab.sessionBaseContent, source: 'session', label: 'Session' };
  }
  return { text: null, source: '', label: '' };
}

function _updateHunkToolbar(tab) {
  const bar = document.getElementById('hunk-toolbar');
  const ctr = document.getElementById('hunk-counter');
  if (!bar || !ctr) return;
  const hunks = (tab && tab.path === activeFilePath && Array.isArray(tab.diffHunks)) ? tab.diffHunks : [];
  if (!hunks.length) {
    bar.style.display = 'none';
    return;
  }
  if (typeof tab.activeHunkIdx !== 'number' || tab.activeHunkIdx < 0 || tab.activeHunkIdx >= hunks.length) {
    tab.activeHunkIdx = 0;
  }
  bar.style.display = 'flex';
  ctr.textContent = `Hunk ${tab.activeHunkIdx + 1}/${hunks.length}`;
}

function gotoHunk(delta) {
  if (!activeFilePath || !openTabs.has(activeFilePath) || !editor) return;
  const tab = openTabs.get(activeFilePath);
  const hunks = tab.diffHunks || [];
  if (!hunks.length) return;
  const n = hunks.length;
  tab.activeHunkIdx = (((tab.activeHunkIdx || 0) + delta) % n + n) % n;
  _updateHunkToolbar(tab);
  const ln = Math.max(1, Math.min(tab.model.getLineCount(), hunks[tab.activeHunkIdx].anchorLine || 1));
  editor.revealLineInCenter(ln);
  editor.setPosition({ lineNumber: ln, column: 1 });
  editor.focus();
}

function _replaceModelHunkLines(model, hunk, origLines) {
  const lineCount = model.getLineCount();
  let range;
  let text;
  if (hunk.kind === 'del') {
    if (hunk.insertAfterLine <= 0) {
      range = new monaco.Range(1, 1, 1, 1);
      text = origLines.join('\n') + '\n';
    } else {
      const afterLn = Math.min(lineCount, hunk.insertAfterLine);
      const col = model.getLineMaxColumn(afterLn);
      range = new monaco.Range(afterLn, col, afterLn, col);
      text = '\n' + origLines.join('\n');
    }
  } else if (origLines.length > 0) {
    const sLn = Math.max(1, Math.min(lineCount, hunk.curStart));
    const eLn = Math.max(sLn, Math.min(lineCount, hunk.curEnd));
    range = new monaco.Range(sLn, 1, eLn, model.getLineMaxColumn(eLn));
    text = origLines.join('\n');
  } else {
    const sLn = Math.max(1, Math.min(lineCount, hunk.curStart));
    const eLn = Math.max(sLn, Math.min(lineCount, hunk.curEnd));
    if (sLn === 1 && eLn === lineCount) {
      range = new monaco.Range(1, 1, lineCount, model.getLineMaxColumn(lineCount));
    } else if (eLn < lineCount) {
      range = new monaco.Range(sLn, 1, eLn + 1, 1);
    } else {
      range = new monaco.Range(sLn - 1, model.getLineMaxColumn(sLn - 1), eLn, model.getLineMaxColumn(eLn));
    }
    text = '';
  }
  model.pushEditOperations([], [{ range, text }], () => null);
}

function revertHunk(idx) {
  if (!activeFilePath || !openTabs.has(activeFilePath)) return;
  const tab = openTabs.get(activeFilePath);
  const hunks = tab.diffHunks || [];
  const targetIdx = typeof idx === 'number' ? idx : (tab.activeHunkIdx || 0);
  const h = hunks[targetIdx];
  const base = _getCompareBase(tab);
  if (!h || base.text === null) return;

  const baseLines = base.text.replace(/\r\n/g, '\n').split('\n');
  const origLines = h.kind === 'add' ? [] : baseLines.slice(h.baseStart - 1, h.baseEnd);
  _replaceModelHunkLines(tab.model, h, origLines);
  _applyInlineDiffDecorations(tab);
  if (diffViewActive) _syncDiffEditorModels(tab);
  showToast('Reverted hunk (Ctrl+Z to undo)');
}

function acceptHunk(idx) {
  if (!activeFilePath || !openTabs.has(activeFilePath)) return;
  const tab = openTabs.get(activeFilePath);
  const hunks = tab.diffHunks || [];
  const targetIdx = typeof idx === 'number' ? idx : (tab.activeHunkIdx || 0);
  const h = hunks[targetIdx];
  const base = _getCompareBase(tab);
  if (!h || base.text === null) return;

  const eol = base.text.includes('\r\n') ? '\r\n' : '\n';
  const baseLines = base.text.replace(/\r\n/g, '\n').split('\n');
  const curLines = tab.model.getValue().replace(/\r\n/g, '\n').split('\n');
  const curSlice = h.kind === 'del' ? [] : curLines.slice(h.curStart - 1, h.curEnd);
  const delCount = h.kind === 'add' ? 0 : Math.max(0, h.baseEnd - h.baseStart + 1);
  baseLines.splice(h.baseStart - 1, delCount, ...curSlice);
  const nextBase = baseLines.join(eol);

  if (base.source === 'git') {
    tab.baseContent = nextBase;
  } else {
    tab.sessionBaseContent = nextBase;
  }
  _applyInlineDiffDecorations(tab);
  if (diffViewActive) _syncDiffEditorModels(tab);
  showToast('Accepted hunk');
}

function _applyInlineDiffDecorations(tab) {
  const pill = document.getElementById('diff-stats-pill');
  if (!tab || tab.path !== activeFilePath || !editor || !tab.model) {
    if (pill && !activeFilePath) pill.style.display = 'none';
    if (!activeFilePath) _updateHunkToolbar(null);
    return;
  }

  const curText = tab.model.getValue();
  const base = _getCompareBase(tab);
  const compareBase = base.text;
  const labelText = base.label;

  if (compareBase === null) {
    tab.diffDecoIds = editor.deltaDecorations(tab.diffDecoIds || [], []);
    tab.diffHunks = [];
    _updateHunkToolbar(tab);
    const st = _getFileGitStatus(tab.path) || tab.gitStatus;
    if (pill) {
      if (st) {
        pill.style.display = 'inline-flex';
        pill.innerHTML = `<span class="git-${_esc(st)}">${_esc(st === 'U' ? 'New (U)' : `Git: ${st}`)}</span>`;
      } else {
        pill.style.display = 'none';
      }
    }
    return;
  }

  const { addedLines, modifiedLines, deletedAfter, hunks } = _computeLineDiff(compareBase, curText);
  tab.diffHunks = hunks;
  _updateHunkToolbar(tab);
  const decos = [];
  for (const ln of addedLines) {
    decos.push({
      range: new monaco.Range(ln, 1, ln, 1),
      options: {
        isWholeLine: true,
        className: 'monaco-diff-line-add',
        linesDecorationsClassName: 'monaco-diff-gutter-add',
        overviewRuler: { color: '#3fb950', position: monaco.editor.OverviewRulerLane.Left },
      },
    });
  }
  for (const ln of modifiedLines) {
    decos.push({
      range: new monaco.Range(ln, 1, ln, 1),
      options: {
        isWholeLine: true,
        className: 'monaco-diff-line-mod',
        linesDecorationsClassName: 'monaco-diff-gutter-mod',
        overviewRuler: { color: '#d29922', position: monaco.editor.OverviewRulerLane.Left },
      },
    });
  }
  for (const del of deletedAfter) {
    const safeLn = Math.min(tab.model.getLineCount(), Math.max(1, del.line));
    decos.push({
      range: new monaco.Range(safeLn, 1, safeLn, 1),
      options: {
        linesDecorationsClassName: 'monaco-diff-gutter-del',
        glyphMarginHoverMessage: { value: `Deleted ${del.count} line(s) from ${labelText}` },
        hoverMessage: { value: `Deleted ${del.count} line(s) from ${labelText}` },
        overviewRuler: { color: '#f85149', position: monaco.editor.OverviewRulerLane.Left },
      },
    });
  }
  tab.diffDecoIds = editor.deltaDecorations(tab.diffDecoIds || [], decos);

  if (pill) {
    const st = _getFileGitStatus(tab.path) || tab.gitStatus;
    if (addedLines.length || modifiedLines.length || deletedAfter.length) {
      const delTotal = deletedAfter.reduce((acc, d) => acc + d.count, 0);
      pill.style.display = 'inline-flex';
      pill.innerHTML =
        (st ? `<strong class="git-${_esc(st)}">${_esc(st)}</strong>` : '') +
        (addedLines.length ? `<span class="ds-add">+${addedLines.length}</span>` : '') +
        (modifiedLines.length ? `<span class="ds-mod">~${modifiedLines.length}</span>` : '') +
        (delTotal ? `<span class="ds-del">-${delTotal}</span>` : '') +
        `<span>vs ${_esc(labelText)}</span>`;
    } else if (st) {
      pill.style.display = 'inline-flex';
      pill.innerHTML = `<span class="git-${_esc(st)}">Git: ${_esc(st)}</span>`;
    } else {
      pill.style.display = 'none';
    }
  }
}

async function _refreshTabDiffBase(tab) {
  if (!tab || !tab.path) return;
  try {
    const resp = await fetch(`/drive/api/editor/diff_base?path=${encodeURIComponent(tab.path)}`);
    const data = await resp.json();
    if (!data.ok) return;
    tab.gitStatus = data.status || '';
    tab.baseContent = typeof data.base_content === 'string' ? data.base_content : null;
    tab.baseLabel = data.base_label || '';
    if (tab.path === activeFilePath) {
      _applyInlineDiffDecorations(tab);
      if (diffViewActive) _syncDiffEditorModels(tab);
    }
    renderTabs();
  } catch (e) {}
}

function _syncDiffEditorModels(tab) {
  if (!diffEditor || !tab) return;
  const baseText = typeof tab.baseContent === 'string'
    ? tab.baseContent
    : (typeof tab.sessionBaseContent === 'string' ? tab.sessionBaseContent : '');
  const prevOrig = diffEditor.getModel()?.original;
  const origModel = monaco.editor.createModel(baseText, tab.language || 'plaintext');
  diffEditor.setModel({ original: origModel, modified: tab.model });
  if (prevOrig && prevOrig !== tab.model) prevOrig.dispose();
}

function toggleDiffView(forceState) {
  const edEl = document.getElementById('monaco-editor');
  const diffEl = document.getElementById('monaco-diff-editor');
  const btn = document.getElementById('diff-toggle-btn');
  if (!edEl || !diffEl || !activeFilePath || !openTabs.has(activeFilePath)) return;

  const next = typeof forceState === 'boolean' ? forceState : !diffViewActive;
  diffViewActive = next;
  if (btn) btn.classList.toggle('is-active', next);

  const tab = openTabs.get(activeFilePath);
  if (next) {
    edEl.style.display = 'none';
    diffEl.style.display = 'block';
    if (!diffEditor) {
      diffEditor = monaco.editor.createDiffEditor(diffEl, {
        theme: _activeEditorTheme,
        automaticLayout: true,
        readOnly: false,
        originalEditable: false,
        renderSideBySide: true,
        fontFamily: "'JetBrains Mono', 'Fira Code', 'Consolas', monospace",
        fontSize: 13.5,
      });
    }
    _syncDiffEditorModels(tab);
  } else {
    if (diffEditor) {
      const m = diffEditor.getModel();
      if (m && m.original && m.original !== tab.model) {
        try { diffEditor.setModel(null); } catch (e) {}
        try { m.original.dispose(); } catch (e) {}
      }
    }
    diffEl.style.display = 'none';
    edEl.style.display = 'block';
    editor.layout();
    _applyInlineDiffDecorations(tab);
  }
}
