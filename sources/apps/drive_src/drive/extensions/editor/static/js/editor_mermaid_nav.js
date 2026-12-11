/**
 * editor_mermaid_nav.js
 * Linked file/anchor navigation and back-history stack for Mermaid IDE preview.
 */
(function (global) {
  'use strict';

  const _navHistory = [];
  let _isNavigatingBack = false;

  function getExt(path) {
    const clean = String(path || '').split('?')[0];
    const m = clean.match(/\.([a-z0-9]+)$/i);
    return m ? m[1].toLowerCase() : '';
  }

  function _getParentDirPath(filePath) {
    const norm = String(filePath || '').replace(/\\/g, '/');
    const idx = norm.lastIndexOf('/');
    if (idx < 0) return '';
    const head = norm.slice(0, idx);
    return /^[A-Za-z]:$/.test(head) ? `${head}/` : head;
  }

  function resolveLinkedPath(rawHref, activeFilePath) {
    let p = String(rawHref || '').trim();
    let hash = '';
    const hashIdx = p.indexOf('#');
    if (hashIdx >= 0) {
      hash = p.slice(hashIdx + 1);
      p = p.slice(0, hashIdx);
    }
    p = p.split('?')[0];
    try { p = decodeURIComponent(p); } catch (_) {}
    p = p.replace(/\\/g, '/').trim();

    if (!p) {
      return { path: '', hash, isAnchorOnly: Boolean(hash) };
    }

    if (/^file:\/\/\//i.test(p)) {
      p = p.slice(8);
    } else if (/^file:\/\//i.test(p)) {
      p = p.slice(7);
    } else if (!/^[A-Za-z]:\//.test(p) && !p.startsWith('/')) {
      const baseDir = _getParentDirPath(activeFilePath);
      p = baseDir ? `${baseDir.replace(/\/+$/, '')}/${p}` : p;
    }

    const parts = p.split('/');
    const stack = [];
    for (let i = 0; i < parts.length; i++) {
      const seg = parts[i];
      if (seg === '' && i === 0) {
        stack.push('');
        continue;
      }
      if (!seg || seg === '.') continue;
      if (seg === '..') {
        if (stack.length > 1 || (stack.length === 1 && !/^[A-Za-z]:$/i.test(stack[0]) && stack[0] !== '')) {
          stack.pop();
        }
      } else {
        stack.push(seg);
      }
    }
    return { path: stack.join('/'), hash, isAnchorOnly: false };
  }

  function updateBackButtons() {
    const canBack = _navHistory.length > 0;
    const btn = document.getElementById('epv-nav-back');
    if (btn) {
      btn.style.display = canBack ? 'inline-flex' : 'none';
      if (canBack) {
        const prevName = _navHistory[_navHistory.length - 1].split('/').pop() || 'previous';
        btn.title = `Back to ${prevName}`;
      }
    }
  }

  function navigateBack(ide) {
    if (!_navHistory.length) return;
    const prevPath = _navHistory.pop();
    updateBackButtons();
    if (!prevPath) return;
    _isNavigatingBack = true;
    const opener = ide?.openFileTab || (typeof openFileTab === 'function' ? openFileTab : null);
    if (opener) {
      Promise.resolve(opener(prevPath)).finally(() => {
        _isNavigatingBack = false;
      });
    } else {
      _isNavigatingBack = false;
    }
  }

  function isEditableTarget(filePath) {
    const ext = getExt(filePath);
    if (!ext) return false;
    if (Array.isArray(global.EDITABLE_EXTS) && global.EDITABLE_EXTS.length) {
      return global.EDITABLE_EXTS.includes(ext);
    }
    return ['md', 'markdown', 'mmd', 'mermaid', 'txt', 'py', 'js', 'ts', 'json', 'yaml', 'yml', 'toml', 'html', 'css', 'sh', 'ps1', 'sql', 'xml', 'csv'].includes(ext);
  }

  function handleNodeLinkClick(linkInfo, ctx) {
    if (!linkInfo || !linkInfo.href) return;
    const href = String(linkInfo.href).trim();
    if (!href) return;

    if (linkInfo.isExternal || /^(?:https?:|mailto:|tel:)/i.test(href)) {
      window.open(href, '_blank', 'noopener,noreferrer');
      return;
    }

    const curPath = ctx.getActiveFilePath();
    const ide = ctx.getIde();
    const resolved = resolveLinkedPath(href, curPath);

    if (resolved.isAnchorOnly && resolved.hash) {
      const slugTarget = resolved.hash.toLowerCase().replace(/[^a-z0-9à-ÿ_-]+/g, '-');
      const lines = ctx.getActiveCodeText().split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        const hm = lines[i].match(/^#{1,6}\s+(.+)$/);
        if (hm) {
          const slug = hm[1].toLowerCase().replace(/[^\w\sà-ÿ-]/g, '').trim().replace(/\s+/g, '-');
          if (slug === slugTarget || slug.includes(slugTarget)) {
            ide?.openFileAt?.(curPath, i + 1, 1);
            return;
          }
        }
      }
      return;
    }

    if (!resolved.path) return;

    if (!isEditableTarget(resolved.path)) {
      window.open(`/drive/api/view?path=${encodeURIComponent(resolved.path)}`, '_blank', 'noopener,noreferrer');
      return;
    }

    if (curPath && curPath.toLowerCase() !== resolved.path.toLowerCase() && !_isNavigatingBack) {
      if (_navHistory[_navHistory.length - 1] !== curPath) {
        _navHistory.push(curPath);
        if (_navHistory.length > 30) _navHistory.shift();
      }
      updateBackButtons();
    }

    const lineMatch = resolved.hash ? resolved.hash.match(/^L(\d+)/i) : null;
    if (lineMatch && ide?.openFileAt) {
      ide.openFileAt(resolved.path, parseInt(lineMatch[1], 10) || 1, 1);
      return;
    }

    const opener = ide?.openFileTab || (typeof openFileTab === 'function' ? openFileTab : null);
    if (opener) opener(resolved.path);
  }

  global._HecosMermaidNav = {
    getExt,
    resolveLinkedPath,
    updateBackButtons,
    navigateBack,
    canGoBack: () => _navHistory.length > 0,
    isEditableTarget,
    handleNodeLinkClick,
  };
})(window);
