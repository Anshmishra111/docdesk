'use strict';

(() => {
  const MAX_IMPORT_BYTES = 200 * 1024;
  const ALLOWED_PASTE_TAGS = new Set([
    'b', 'strong', 'i', 'em', 'u', 's', 'h1', 'h2', 'h3',
    'p', 'div', 'br', 'hr', 'ul', 'ol', 'li', 'blockquote', 'code', 'pre',
  ]);
  const DROP_PASTE_TAGS = new Set(['script', 'style', 'iframe', 'object', 'embed', 'svg', 'noscript']);

  const $ = id => document.getElementById(id);

  const state = {
    users: [],
    userMap: new Map(),
    activeUserId: localStorage.getItem('docdesk_user') || 'asha',
    docs: [],
    currentDoc: null,
    dirty: false,
    saving: false,
    conflictDoc: null,
    searchQuery: '',
    toastTimer: null,
    pendingAction: null,
  };

  function userInfo(userId) {
    return state.userMap.get(userId) || {
      id: userId,
      name: userId,
      title: '',
      initials: String(userId || '?').slice(0, 2).toUpperCase(),
      color: '#64748b',
    };
  }

  function formatRelativeTime(iso) {
    if (!iso) return '';
    const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
    if (diffSec < 45) return 'just now';
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return `${diffHr}h ago`;
    const diffDays = Math.floor(diffHr / 24);
    if (diffDays < 7) return `${diffDays}d ago`;
    return new Date(iso).toLocaleDateString();
  }

  function showToast(message, type = 'info', duration = 3200) {
    const el = $('toast');
    el.textContent = message;
    el.className = `toast ${type}`;
    el.hidden = false;
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => {
      el.hidden = true;
    }, duration);
  }

  async function api(url, options = {}) {
    const { method = 'GET', body } = options;
    const headers = { 'x-user': state.activeUserId };
    if (body !== undefined) headers['content-type'] = 'application/json';

    const res = await fetch(url, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || `Request failed (${res.status})`);
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  function canEditCurrent() {
    return Boolean(state.currentDoc && (state.currentDoc.role === 'owner' || state.currentDoc.role === 'editor'));
  }

  function isOwnerCurrent() {
    return Boolean(state.currentDoc && state.currentDoc.role === 'owner');
  }

  function updateAvatar(el, userId) {
    const u = userInfo(userId);
    el.textContent = u.initials;
    el.style.background = u.color;
  }

  function updateWordCount() {
    const text = ($('page').innerText || '').trim();
    const words = text ? text.split(/\s+/).length : 0;
    const chars = text.length;
    $('wordCount').textContent = `${words} ${words === 1 ? 'word' : 'words'} · ${chars} chars`;
  }

  function setSaveState(mode) {
    const badge = $('saveState');
    badge.className = 'save-state';
    if (mode === 'saving') {
      badge.textContent = 'Saving...';
      badge.classList.add('dirty');
      $('saveBtn').disabled = true;
    } else if (mode === 'dirty') {
      badge.textContent = 'Unsaved changes';
      badge.classList.add('dirty');
      $('saveBtn').disabled = !canEditCurrent();
    } else if (mode === 'conflict') {
      badge.textContent = 'Save conflict';
      badge.classList.add('conflict');
      $('saveBtn').disabled = !canEditCurrent();
    } else {
      badge.textContent = 'Saved';
      $('saveBtn').disabled = true;
    }
  }

  function updateDocMeta() {
    const doc = state.currentDoc;
    if (!doc) return;
    const roleBadge = $('roleBadge');
    if (doc.role === 'owner') {
      roleBadge.textContent = 'Owner';
      roleBadge.className = 'role-pill role-owner';
    } else if (doc.role === 'editor') {
      roleBadge.textContent = 'Can edit';
      roleBadge.className = 'role-pill role-editor';
    } else {
      roleBadge.textContent = 'View only';
      roleBadge.className = 'role-pill role-viewer';
    }

    const updatedBy = userInfo(doc.updatedBy).name.split(' ')[0];
    const parts = [`v${doc.version}`, `Updated ${formatRelativeTime(doc.updatedAt)} by ${updatedBy}`];
    if (doc.importedFrom) parts.push(`Imported from ${doc.importedFrom}`);
    $('docMetaText').textContent = parts.join(' · ');

    const shareCount = Object.keys(doc.shares || {}).length;
    const shareBadge = $('shareCountBadge');
    shareBadge.textContent = String(shareCount);
    shareBadge.hidden = shareCount === 0;
  }

  function updateToolbarState() {
    if (!canEditCurrent()) return;
    document.querySelectorAll('.tool-btn[data-cmd]').forEach(btn => {
      const cmd = btn.dataset.cmd;
      if (['undo', 'redo', 'removeFormat'].includes(cmd)) return;
      try {
        btn.classList.toggle('active', Boolean(document.queryCommandState(cmd)));
      } catch {
        btn.classList.remove('active');
      }
    });

    try {
      const raw = String(document.queryCommandValue('formatBlock') || 'p').replace(/[<>]/g, '').toLowerCase();
      const map = { div: 'p', p: 'p', h1: 'h1', h2: 'h2', h3: 'h3', blockquote: 'blockquote' };
      const value = map[raw] || 'p';
      $('blockFormat').value = value;
    } catch {
      $('blockFormat').value = 'p';
    }
  }

  function renderSidebar() {
    const mine = state.docs.filter(d => d.owner === state.activeUserId);
    const shared = state.docs.filter(d => d.owner !== state.activeUserId);

    $('mineCount').textContent = String(mine.length);
    $('sharedCount').textContent = String(shared.length);

    renderDocList($('mineList'), mine, true);
    renderDocList($('sharedList'), shared, false);
  }

  function renderDocList(container, docs, isOwnedList) {
    container.replaceChildren();
    if (!docs.length) {
      const empty = document.createElement('div');
      empty.className = 'list-empty';
      empty.textContent = state.searchQuery
        ? 'No matching documents.'
        : (isOwnedList ? 'Create or import a document.' : 'Nothing shared with you yet.');
      container.append(empty);
      return;
    }

    for (const doc of docs) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'doc-item';
      if (state.currentDoc && state.currentDoc.id === doc.id) {
        btn.classList.add('active');
      }

      const top = document.createElement('div');
      top.className = 'doc-item-top';

      const title = document.createElement('span');
      title.className = 'doc-item-title';
      title.textContent = doc.title;
      top.append(title);

      if (isOwnedList) {
        const shareCount = Object.keys(doc.shares || {}).length;
        if (shareCount > 0) {
          const badge = document.createElement('span');
          badge.className = 'tiny-badge shared';
          badge.textContent = `Shared · ${shareCount}`;
          top.append(badge);
        }
      } else {
        const badge = document.createElement('span');
        badge.className = `tiny-badge ${doc.role}`;
        badge.textContent = doc.role === 'editor' ? 'Can edit' : 'View only';
        top.append(badge);
      }

      const meta = document.createElement('div');
      meta.className = 'doc-item-meta';
      const ownerLabel = isOwnedList
        ? `Updated ${formatRelativeTime(doc.updatedAt)}`
        : `From ${userInfo(doc.owner).name.split(' ')[0]} · ${formatRelativeTime(doc.updatedAt)}`;
      meta.textContent = ownerLabel;

      btn.append(top, meta);
      if (doc.excerpt) {
        const excerpt = document.createElement('div');
        excerpt.className = 'doc-item-excerpt';
        excerpt.textContent = doc.excerpt;
        btn.append(excerpt);
      }

      btn.addEventListener('click', () => {
        if (state.currentDoc && state.currentDoc.id === doc.id) {
          closeMobileSidebar();
          return;
        }
        guardUnsaved(() => openDoc(doc.id));
      });
      container.append(btn);
    }
  }

  function showEmptyState() {
    state.currentDoc = null;
    state.dirty = false;
    state.conflictDoc = null;
    $('editorView').hidden = true;
    $('emptyState').hidden = false;
    renderSidebar();
  }

  function showDocument(doc) {
    state.currentDoc = doc;
    state.dirty = false;
    state.conflictDoc = null;
    localStorage.setItem(`docdesk_last_${state.activeUserId}`, doc.id);

    $('emptyState').hidden = true;
    $('editorView').hidden = false;
    $('docTitle').value = doc.title;
    $('page').innerHTML = doc.content || '<p><br></p>';

    const editable = canEditCurrent();
    $('docTitle').disabled = !editable;
    $('page').setAttribute('contenteditable', editable ? 'true' : 'false');
    $('toolbar').hidden = !editable;
    $('readonlyBanner').hidden = editable;
    $('conflictBanner').hidden = true;
    $('deleteBtn').hidden = !isOwnerCurrent();

    setSaveState('saved');
    updateDocMeta();
    updateWordCount();
    renderSidebar();
    closeMobileSidebar();
  }

  async function refreshDocs({ keepSelection = true } = {}) {
    const q = state.searchQuery ? `?q=${encodeURIComponent(state.searchQuery)}` : '';
    state.docs = await api(`/api/docs${q}`);
    renderSidebar();

    if (!keepSelection) return;
    if (state.currentDoc && !state.docs.some(d => d.id === state.currentDoc.id) && !state.searchQuery) {
      showEmptyState();
    }
  }

  async function openDoc(docId) {
    try {
      const doc = await api(`/api/docs/${encodeURIComponent(docId)}`);
      showDocument(doc);
    } catch (err) {
      showToast(err.message, 'error');
      await refreshDocs();
    }
  }

  async function createNewDoc() {
    try {
      const doc = await api('/api/docs', {
        method: 'POST',
        body: { title: 'Untitled document', content: '<p><br></p>' },
      });
      state.searchQuery = '';
      $('searchInput').value = '';
      await refreshDocs({ keepSelection: false });
      showDocument(doc);
      $('docTitle').focus();
      $('docTitle').select();
      showToast('Created new document', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function saveCurrentDoc() {
    if (!state.currentDoc || !canEditCurrent() || state.saving) return false;
    const title = $('docTitle').value.trim();
    if (!title) {
      showToast('Document title cannot be empty.', 'error');
      $('docTitle').focus();
      return false;
    }

    state.saving = true;
    setSaveState('saving');

    try {
      const updated = await api(`/api/docs/${encodeURIComponent(state.currentDoc.id)}`, {
        method: 'PUT',
        body: {
          title,
          content: $('page').innerHTML,
          expectedVersion: state.currentDoc.version,
        },
      });
      state.saving = false;
      state.currentDoc = updated;
      state.dirty = false;
      state.conflictDoc = null;
      $('conflictBanner').hidden = true;
      setSaveState('saved');
      updateDocMeta();
      await refreshDocs({ keepSelection: false });
      showToast('Saved changes', 'success', 2000);
      return true;
    } catch (err) {
      state.saving = false;
      if (err.status === 409 && err.data && err.data.current) {
        state.conflictDoc = err.data.current;
        $('conflictText').textContent = err.message;
        $('conflictBanner').hidden = false;
        setSaveState('conflict');
        showToast('Version conflict — review banner above.', 'error', 4500);
      } else {
        setSaveState('dirty');
        showToast(err.message, 'error');
      }
      return false;
    }
  }

  function guardUnsaved(action) {
    if (!state.dirty) {
      action();
      return;
    }
    state.pendingAction = action;
    $('unsavedModal').hidden = false;
  }

  function closeModal(id) {
    $(id).hidden = true;
  }

  async function handleFileImport(file) {
    if (!file) return;
    if (!/\.(txt|md)$/i.test(file.name)) {
      showToast('Unsupported file type. Choose a .txt or .md file.', 'error', 4200);
      return;
    }
    if (file.size > MAX_IMPORT_BYTES) {
      showToast('File exceeds the 200 KB import limit.', 'error', 4200);
      return;
    }

    try {
      const content = await file.text();
      const doc = await api('/api/docs/import', {
        method: 'POST',
        body: { filename: file.name, content },
      });
      state.searchQuery = '';
      $('searchInput').value = '';
      await refreshDocs({ keepSelection: false });
      showDocument(doc);
      showToast(`Imported ${file.name}`, 'success');
    } catch (err) {
      showToast(err.message, 'error', 4200);
    }
  }

  // Share Modal
  function openShareModal() {
    if (!state.currentDoc) return;
    const doc = state.currentDoc;
    $('shareDocName').textContent = doc.title;

    const isOwner = isOwnerCurrent();
    $('shareReadonlyNote').hidden = isOwner;

    const shareMap = doc.shares || {};
    const availableUsers = state.users.filter(u => u.id !== doc.owner && !shareMap[u.id]);

    const form = $('shareForm');
    const userSelect = $('shareUserSelect');
    userSelect.replaceChildren();

    if (isOwner && availableUsers.length > 0) {
      form.hidden = false;
      for (const u of availableUsers) {
        userSelect.append(new Option(`${u.name} (${u.title})`, u.id));
      }
    } else {
      form.hidden = true;
    }

    const list = $('peopleList');
    list.replaceChildren();

    // Owner row
    list.append(buildPersonRow(doc.owner, 'owner', false));

    // Shared collaborators
    for (const [userId, role] of Object.entries(shareMap)) {
      list.append(buildPersonRow(userId, role, isOwner));
    }

    $('shareModal').hidden = false;
  }

  function buildPersonRow(userId, role, editable) {
    const u = userInfo(userId);
    const row = document.createElement('div');
    row.className = 'person-row';

    const info = document.createElement('div');
    info.className = 'person-info';

    const avatar = document.createElement('span');
    avatar.className = 'avatar';
    avatar.textContent = u.initials;
    avatar.style.background = u.color;

    const text = document.createElement('div');
    const name = document.createElement('div');
    name.className = 'person-name';
    name.textContent = userId === state.activeUserId ? `${u.name} (you)` : u.name;
    const title = document.createElement('div');
    title.className = 'person-title';
    title.textContent = u.title;
    text.append(name, title);
    info.append(avatar, text);

    const controls = document.createElement('div');
    controls.className = 'person-controls';

    if (role === 'owner') {
      const badge = document.createElement('span');
      badge.className = 'role-pill role-owner';
      badge.textContent = 'Owner';
      controls.append(badge);
    } else if (editable) {
      const select = document.createElement('select');
      select.className = 'person-role-select';
      select.setAttribute('aria-label', `Permission for ${u.name}`);
      select.append(new Option('Can edit', 'editor'), new Option('View only', 'viewer'));
      select.value = role;
      select.addEventListener('change', async () => {
        try {
          const updated = await api(`/api/docs/${encodeURIComponent(state.currentDoc.id)}/share`, {
            method: 'POST',
            body: { user: userId, role: select.value },
          });
          state.currentDoc = updated;
          updateDocMeta();
          await refreshDocs({ keepSelection: false });
          showToast(`Updated ${u.name} to ${select.value === 'editor' ? 'Can edit' : 'View only'}`, 'success');
        } catch (err) {
          showToast(err.message, 'error');
          openShareModal();
        }
      });

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'btn btn-sm btn-danger-outline';
      removeBtn.textContent = 'Remove';
      removeBtn.addEventListener('click', async () => {
        try {
          const updated = await api(
            `/api/docs/${encodeURIComponent(state.currentDoc.id)}/share/${encodeURIComponent(userId)}`,
            { method: 'DELETE' }
          );
          state.currentDoc = updated;
          updateDocMeta();
          await refreshDocs({ keepSelection: false });
          openShareModal();
          showToast(`Removed ${u.name}'s access`, 'success');
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
      controls.append(select, removeBtn);
    } else {
      const badge = document.createElement('span');
      badge.className = `role-pill role-${role}`;
      badge.textContent = role === 'editor' ? 'Can edit' : 'View only';
      controls.append(badge);
    }

    row.append(info, controls);
    return row;
  }

  // Client-side paste sanitizer (mirrors server allowlist to keep editor DOM clean)
  function sanitizePastedHtml(rawHtml) {
    const parser = new DOMParser();
    const doc = parser.parseFromString(rawHtml, 'text/html');

    function walk(node) {
      if (node.nodeType === Node.TEXT_NODE) {
        return node.textContent
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;');
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return '';
      const tag = node.tagName.toLowerCase();
      if (DROP_PASTE_TAGS.has(tag)) return '';

      let inner = '';
      node.childNodes.forEach(child => {
        inner += walk(child);
      });

      if (!ALLOWED_PASTE_TAGS.has(tag)) return inner;
      if (tag === 'br' || tag === 'hr') return `<${tag}>`;
      return `<${tag}>${inner}</${tag}>`;
    }

    let result = '';
    doc.body.childNodes.forEach(child => {
      result += walk(child);
    });
    return result;
  }

  // Export DOM HTML to clean Markdown
  function htmlToMarkdown(container) {
    function inline(node) {
      if (node.nodeType === Node.TEXT_NODE) return node.textContent;
      if (node.nodeType !== Node.ELEMENT_NODE) return '';
      const tag = node.tagName.toLowerCase();
      const children = Array.from(node.childNodes).map(inline).join('');
      if (tag === 'strong' || tag === 'b') return `**${children}**`;
      if (tag === 'em' || tag === 'i') return `*${children}*`;
      if (tag === 's' || tag === 'strike' || tag === 'del') return `~~${children}~~`;
      if (tag === 'code') return `\`${children}\``;
      if (tag === 'br') return '\n';
      return children;
    }

    const lines = [];
    for (const node of container.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) {
        const text = node.textContent.trim();
        if (text) lines.push(text, '');
        continue;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) continue;
      const tag = node.tagName.toLowerCase();

      if (tag === 'h1') lines.push(`# ${inline(node).trim()}`, '');
      else if (tag === 'h2') lines.push(`## ${inline(node).trim()}`, '');
      else if (tag === 'h3') lines.push(`### ${inline(node).trim()}`, '');
      else if (tag === 'blockquote') lines.push(`> ${inline(node).trim()}`, '');
      else if (tag === 'hr') lines.push('---', '');
      else if (tag === 'pre') lines.push('```', node.textContent, '```', '');
      else if (tag === 'ul') {
        node.querySelectorAll(':scope > li').forEach(li => lines.push(`- ${inline(li).trim()}`));
        lines.push('');
      } else if (tag === 'ol') {
        node.querySelectorAll(':scope > li').forEach((li, idx) => lines.push(`${idx + 1}. ${inline(li).trim()}`));
        lines.push('');
      } else {
        const text = inline(node).trim();
        if (text) lines.push(text, '');
      }
    }
    return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
  }

  function exportMarkdown() {
    if (!state.currentDoc) return;
    const md = htmlToMarkdown($('page'));
    const slug = $('docTitle').value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'document';
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${slug}.md`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(`Exported ${slug}.md`, 'success');
  }

  function closeMobileSidebar() {
    $('sidebar').classList.remove('open');
  }

  function wireEvents() {
    // Account switcher
    $('userSelect').addEventListener('change', () => {
      const nextUser = $('userSelect').value;
      if (nextUser === state.activeUserId) return;
      guardUnsaved(async () => {
        state.activeUserId = nextUser;
        $('userSelect').value = nextUser;
        localStorage.setItem('docdesk_user', nextUser);
        updateAvatar($('activeAvatar'), nextUser);
        state.dirty = false;
        state.currentDoc = null;
        await refreshDocs({ keepSelection: false });
        const lastId = localStorage.getItem(`docdesk_last_${nextUser}`);
        if (lastId && state.docs.some(d => d.id === lastId)) {
          await openDoc(lastId);
        } else if (state.docs.length) {
          await openDoc(state.docs[0].id);
        } else {
          showEmptyState();
        }
        showToast(`Signed in as ${userInfo(nextUser).name}`, 'info', 2000);
      });
      // Revert visual select until guard confirms
      if (state.dirty) $('userSelect').value = state.activeUserId;
    });

    // New & import
    $('newDocBtn').addEventListener('click', () => guardUnsaved(createNewDoc));
    $('emptyNewBtn').addEventListener('click', createNewDoc);
    $('emptyImportBtn').addEventListener('click', () => $('fileInput').click());

    const dropzone = $('dropzone');
    dropzone.addEventListener('click', () => $('fileInput').click());
    dropzone.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        $('fileInput').click();
      }
    });
    dropzone.addEventListener('dragover', e => {
      e.preventDefault();
      dropzone.classList.add('dragover');
    });
    dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
    dropzone.addEventListener('drop', e => {
      e.preventDefault();
      dropzone.classList.remove('dragover');
      const file = e.dataTransfer.files[0];
      if (file) guardUnsaved(() => handleFileImport(file));
    });

    $('fileInput').addEventListener('change', e => {
      const file = e.target.files[0];
      e.target.value = '';
      if (file) guardUnsaved(() => handleFileImport(file));
    });

    // Search
    let searchTimer = null;
    $('searchInput').addEventListener('input', e => {
      state.searchQuery = e.target.value.trim();
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => refreshDocs({ keepSelection: false }), 150);
    });

    // Save / Mark dirty
    $('saveBtn').addEventListener('click', saveCurrentDoc);
    const onEdit = () => {
      if (!canEditCurrent()) return;
      state.dirty = true;
      setSaveState(state.conflictDoc ? 'conflict' : 'dirty');
      updateWordCount();
    };
    $('docTitle').addEventListener('input', onEdit);
    $('page').addEventListener('input', onEdit);

    // Safe paste
    $('page').addEventListener('paste', e => {
      if (!canEditCurrent()) {
        e.preventDefault();
        return;
      }
      e.preventDefault();
      const html = e.clipboardData.getData('text/html');
      const text = e.clipboardData.getData('text/plain');
      if (html) {
        const clean = sanitizePastedHtml(html);
        document.execCommand('insertHTML', false, clean);
      } else {
        document.execCommand('insertText', false, text);
      }
      onEdit();
    });

    // Formatting toolbar
    document.querySelectorAll('.tool-btn[data-cmd]').forEach(btn => {
      btn.addEventListener('mousedown', e => e.preventDefault());
      btn.addEventListener('click', () => {
        if (!canEditCurrent()) return;
        $('page').focus();
        document.execCommand(btn.dataset.cmd, false, null);
        onEdit();
        updateToolbarState();
      });
    });

    $('blockFormat').addEventListener('change', e => {
      if (!canEditCurrent()) return;
      const tag = e.target.value;
      $('page').focus();
      document.execCommand('formatBlock', false, `<${tag}>`);
      onEdit();
      updateToolbarState();
    });

    document.addEventListener('selectionchange', () => {
      const sel = window.getSelection();
      if (sel && sel.rangeCount && $('page').contains(sel.anchorNode)) {
        updateToolbarState();
      }
    });

    // Conflict actions
    $('reloadLatestBtn').addEventListener('click', () => {
      if (state.conflictDoc) {
        showDocument(state.conflictDoc);
        showToast('Reloaded latest version', 'info');
      }
    });

    $('copyDraftBtn').addEventListener('click', async () => {
      try {
        const baseTitle = $('docTitle').value.trim() || 'Untitled document';
        const copy = await api('/api/docs', {
          method: 'POST',
          body: {
            title: `${baseTitle} (copy)`.slice(0, 120),
            content: $('page').innerHTML,
          },
        });
        await refreshDocs({ keepSelection: false });
        showDocument(copy);
        showToast('Saved your draft as a new copy', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    // Share modal
    $('shareBtn').addEventListener('click', openShareModal);
    $('shareForm').addEventListener('submit', async e => {
      e.preventDefault();
      if (!state.currentDoc) return;
      const targetUser = $('shareUserSelect').value;
      const role = $('shareRoleSelect').value;
      if (!targetUser) return;
      try {
        const updated = await api(`/api/docs/${encodeURIComponent(state.currentDoc.id)}/share`, {
          method: 'POST',
          body: { user: targetUser, role },
        });
        state.currentDoc = updated;
        updateDocMeta();
        await refreshDocs({ keepSelection: false });
        openShareModal();
        showToast(`Shared with ${userInfo(targetUser).name}`, 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    // Export menu
    $('exportBtn').addEventListener('click', e => {
      e.stopPropagation();
      const menu = $('exportMenu');
      const willOpen = menu.hidden;
      menu.hidden = !willOpen;
      $('exportBtn').setAttribute('aria-expanded', String(willOpen));
    });
    $('exportMdBtn').addEventListener('click', () => {
      $('exportMenu').hidden = true;
      exportMarkdown();
    });
    $('printBtn').addEventListener('click', () => {
      $('exportMenu').hidden = true;
      window.print();
    });
    document.addEventListener('click', e => {
      if (!e.target.closest('.dropdown')) {
        $('exportMenu').hidden = true;
        $('exportBtn').setAttribute('aria-expanded', 'false');
      }
    });

    // Delete modal
    $('deleteBtn').addEventListener('click', () => {
      if (!state.currentDoc || !isOwnerCurrent()) return;
      $('deleteDocName').textContent = state.currentDoc.title;
      $('deleteModal').hidden = false;
    });
    $('confirmDeleteBtn').addEventListener('click', async () => {
      if (!state.currentDoc) return;
      const deletedId = state.currentDoc.id;
      try {
        await api(`/api/docs/${encodeURIComponent(deletedId)}`, { method: 'DELETE' });
        closeModal('deleteModal');
        showEmptyState();
        await refreshDocs({ keepSelection: false });
        showToast('Document deleted', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    // Unsaved changes modal
    $('unsavedCancelBtn').addEventListener('click', () => {
      state.pendingAction = null;
      $('userSelect').value = state.activeUserId;
      closeModal('unsavedModal');
    });
    $('unsavedDiscardBtn').addEventListener('click', () => {
      const fn = state.pendingAction;
      state.pendingAction = null;
      state.dirty = false;
      closeModal('unsavedModal');
      if (fn) fn();
    });
    $('unsavedSaveBtn').addEventListener('click', async () => {
      const fn = state.pendingAction;
      const ok = await saveCurrentDoc();
      if (ok) {
        state.pendingAction = null;
        closeModal('unsavedModal');
        if (fn) fn();
      }
    });

    // Generic modal close
    document.querySelectorAll('[data-close]').forEach(btn => {
      btn.addEventListener('click', () => closeModal(btn.dataset.close));
    });
    document.querySelectorAll('.modal-backdrop').forEach(backdrop => {
      backdrop.addEventListener('click', e => {
        if (e.target === backdrop && backdrop.id !== 'unsavedModal') {
          backdrop.hidden = true;
        }
      });
    });

    // Mobile sidebar toggle
    $('menuToggle').addEventListener('click', () => {
      $('sidebar').classList.toggle('open');
    });

    // Keyboard shortcuts
    window.addEventListener('keydown', e => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        if (state.currentDoc && canEditCurrent()) {
          e.preventDefault();
          saveCurrentDoc();
        }
      }
      if (e.key === 'Escape') {
        closeModal('shareModal');
        closeModal('deleteModal');
        $('exportMenu').hidden = true;
      }
    });

    window.addEventListener('beforeunload', e => {
      if (state.dirty) e.preventDefault();
    });
  }

  async function init() {
    wireEvents();
    try {
      const { users } = await api('/api/users');
      state.users = users;
      state.userMap = new Map(users.map(u => [u.id, u]));

      const select = $('userSelect');
      select.replaceChildren();
      for (const u of users) {
        select.append(new Option(`${u.name} — ${u.title}`, u.id));
      }

      if (!state.userMap.has(state.activeUserId)) {
        state.activeUserId = users[0].id;
      }
      select.value = state.activeUserId;
      updateAvatar($('activeAvatar'), state.activeUserId);

      await refreshDocs({ keepSelection: false });
      const lastId = localStorage.getItem(`docdesk_last_${state.activeUserId}`);
      if (lastId && state.docs.some(d => d.id === lastId)) {
        await openDoc(lastId);
      } else if (state.docs.length) {
        await openDoc(state.docs[0].id);
      } else {
        showEmptyState();
      }
    } catch (err) {
      showToast(`Failed to load workspace: ${err.message}`, 'error', 6000);
    }
  }

  init();
})();
