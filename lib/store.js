'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { sanitizeHtml, stripTagsToText } = require('./sanitize');

const VALID_ROLES = new Set(['editor', 'viewer']);

function nowIso(offsetMs = 0) {
  return new Date(Date.now() + offsetMs).toISOString();
}

function createSeedDocs() {
  return [
    {
      id: 'seed-roadmap-q1',
      title: 'Q1 Product Roadmap',
      owner: 'asha',
      shares: { ben: 'editor', chitra: 'viewer' },
      version: 3,
      createdAt: nowIso(-1000 * 60 * 60 * 72),
      updatedAt: nowIso(-1000 * 60 * 24),
      updatedBy: 'asha',
      importedFrom: null,
      content: sanitizeHtml(
        '<h1>Q1 Product Roadmap</h1>' +
        '<p>Shared working brief for aligning product, engineering, and design milestones.</p>' +
        '<h2>Top Priorities</h2>' +
        '<ul>' +
        '<li><strong>Document Reliability</strong> — Optimistic concurrency checks prevent silent overwrites when two teammates edit the same draft.</li>' +
        '<li><strong>Safe File Import</strong> — Convert uploaded <code>.md</code> and <code>.txt</code> files directly into structured editable documents.</li>' +
        '<li><strong>Clear Access Control</strong> — Distinguish owned docs from shared docs with explicit <em>editor</em> and <em>viewer</em> roles.</li>' +
        '</ul>' +
        '<h2>Launch Checklist</h2>' +
        '<ol>' +
        '<li>Finalize core editing toolbar and keyboard shortcuts.</li>' +
        '<li>Verify sharing revoke and read-only enforcement on server.</li>' +
        '<li>Publish deployed build and walkthrough video.</li>' +
        '</ol>' +
        '<blockquote>Focus on depth in the core document workflow before adding real-time CRDT sync.</blockquote>'
      ),
    },
    {
      id: 'seed-api-migration',
      title: 'API Migration Checklist',
      owner: 'ben',
      shares: { asha: 'editor' },
      version: 2,
      createdAt: nowIso(-1000 * 60 * 60 * 48),
      updatedAt: nowIso(-1000 * 60 * 95),
      updatedBy: 'ben',
      importedFrom: 'api-checklist.md',
      content: sanitizeHtml(
        '<h1>API Migration Checklist</h1>' +
        '<p>Imported from <code>api-checklist.md</code> and shared with Asha for sign-off.</p>' +
        '<h2>Rollout Steps</h2>' +
        '<ol>' +
        '<li>Verify <code>/api/health</code> returns HTTP 200 after deployment.</li>' +
        '<li>Confirm file-backed storage writes atomically via temp file rename.</li>' +
        '<li>Audit all routes for <u>server-side permission checks</u> before merging.</li>' +
        '</ol>' +
        '<h2>Open Questions</h2>' +
        '<ul>' +
        '<li>Move JSON store to SQLite or Postgres when horizontal scaling is needed.</li>' +
        '<li>Replace mocked <code>x-user</code> header with signed session cookies.</li>' +
        '</ul>'
      ),
    },
    {
      id: 'seed-design-notes',
      title: 'Editor Design Guidelines',
      owner: 'chitra',
      shares: { asha: 'viewer' },
      version: 1,
      createdAt: nowIso(-1000 * 60 * 60 * 24),
      updatedAt: nowIso(-1000 * 60 * 180),
      updatedBy: 'chitra',
      importedFrom: null,
      content: sanitizeHtml(
        '<h1>Editor Design Guidelines</h1>' +
        '<p>This document is shared with Asha as <strong>view only</strong> to demonstrate role-based access enforcement.</p>' +
        '<h2>Visual Principles</h2>' +
        '<ul>' +
        '<li>Keep the writing canvas calm, high-contrast, and centered like a sheet of paper.</li>' +
        '<li>Surface document ownership and share permissions without cluttering the editor.</li>' +
        '<li>Give instant inline feedback for saves, imports, and version conflicts.</li>' +
        '</ul>'
      ),
    },
  ];
}

function normalizeDoc(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id : crypto.randomUUID();
  const owner = typeof raw.owner === 'string' ? raw.owner : 'asha';
  const shares = {};

  if (raw.shares && typeof raw.shares === 'object' && !Array.isArray(raw.shares)) {
    for (const [userId, role] of Object.entries(raw.shares)) {
      if (userId !== owner && VALID_ROLES.has(role)) shares[userId] = role;
    }
  } else if (Array.isArray(raw.sharedWith)) {
    // Backwards-compatible migration from v1 schema.
    for (const userId of raw.sharedWith) {
      if (typeof userId === 'string' && userId !== owner) shares[userId] = 'editor';
    }
  }

  const createdAt = typeof raw.createdAt === 'string' ? raw.createdAt : nowIso();
  const updatedAt = typeof raw.updatedAt === 'string' ? raw.updatedAt : createdAt;

  return {
    id,
    title: typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim().slice(0, 120) : 'Untitled document',
    content: sanitizeHtml(raw.content || '<p><br></p>'),
    owner,
    shares,
    version: Number.isInteger(raw.version) && raw.version >= 1 ? raw.version : 1,
    createdAt,
    updatedAt,
    updatedBy: typeof raw.updatedBy === 'string' ? raw.updatedBy : owner,
    importedFrom: typeof raw.importedFrom === 'string' ? raw.importedFrom : null,
  };
}

function getRole(doc, userId) {
  if (!doc || !userId) return null;
  if (doc.owner === userId) return 'owner';
  return doc.shares[userId] || null;
}

function canRead(doc, userId) {
  return getRole(doc, userId) !== null;
}

function canWrite(doc, userId) {
  const role = getRole(doc, userId);
  return role === 'owner' || role === 'editor';
}

function canManage(doc, userId) {
  return getRole(doc, userId) === 'owner';
}

function toSummary(doc, userId) {
  const text = stripTagsToText(doc.content);
  return {
    id: doc.id,
    title: doc.title,
    owner: doc.owner,
    role: getRole(doc, userId),
    shares: { ...doc.shares },
    sharedWith: Object.keys(doc.shares),
    version: doc.version,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
    updatedBy: doc.updatedBy,
    importedFrom: doc.importedFrom,
    excerpt: text.slice(0, 110),
  };
}

function toDetail(doc, userId) {
  return {
    ...doc,
    shares: { ...doc.shares },
    sharedWith: Object.keys(doc.shares),
    role: getRole(doc, userId),
  };
}

function writeAtomic(filePath, data) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  const payload = JSON.stringify(data, null, 2);
  fs.writeFileSync(tmpPath, payload, 'utf8');

  try {
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    // Windows occasionally throws EPERM/EBUSY transiently when replacing an existing file.
    if (err && (err.code === 'EPERM' || err.code === 'EBUSY')) {
      fs.copyFileSync(tmpPath, filePath);
      fs.unlinkSync(tmpPath);
    } else {
      try { fs.unlinkSync(tmpPath); } catch {}
      throw err;
    }
  }
}

class DocumentStore {
  constructor(filePath, { seed = false } = {}) {
    this.filePath = filePath;
    this.docs = [];
    this._load(seed);
  }

  _load(seed) {
    if (fs.existsSync(this.filePath)) {
      const raw = fs.readFileSync(this.filePath, 'utf8').trim();
      if (raw) {
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) {
          throw new Error(`Invalid data store format in ${this.filePath}: expected an array`);
        }
        this.docs = parsed.map(normalizeDoc).filter(Boolean);
        return;
      }
    }

    this.docs = seed ? createSeedDocs() : [];
    if (seed) {
      this._persist();
    }
  }

  _persist() {
    writeAtomic(this.filePath, this.docs);
  }

  listForUser(userId, query = '') {
    const q = String(query || '').trim().toLowerCase();
    return this.docs
      .filter(doc => canRead(doc, userId))
      .filter(doc => {
        if (!q) return true;
        return (
          doc.title.toLowerCase().includes(q) ||
          stripTagsToText(doc.content).toLowerCase().includes(q) ||
          doc.owner.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map(doc => toSummary(doc, userId));
  }

  findById(id) {
    return this.docs.find(doc => doc.id === id) || null;
  }

  create({ owner, title, content, importedFrom = null }) {
    const ts = nowIso();
    const doc = {
      id: crypto.randomUUID(),
      title: title || 'Untitled document',
      content: sanitizeHtml(content || '<p><br></p>'),
      owner,
      shares: {},
      version: 1,
      createdAt: ts,
      updatedAt: ts,
      updatedBy: owner,
      importedFrom: importedFrom || null,
    };
    this.docs.unshift(doc);
    this._persist();
    return doc;
  }

  update(doc, { title, content, updatedBy }) {
    doc.title = title;
    doc.content = sanitizeHtml(content);
    doc.version += 1;
    doc.updatedAt = nowIso();
    doc.updatedBy = updatedBy;
    this._persist();
    return doc;
  }

  setShare(doc, targetUserId, role) {
    doc.shares[targetUserId] = role;
    doc.updatedAt = nowIso();
    this._persist();
    return doc;
  }

  removeShare(doc, targetUserId) {
    const existed = Object.prototype.hasOwnProperty.call(doc.shares, targetUserId);
    if (existed) {
      delete doc.shares[targetUserId];
      doc.updatedAt = nowIso();
      this._persist();
    }
    return existed;
  }

  delete(id) {
    const idx = this.docs.findIndex(doc => doc.id === id);
    if (idx === -1) return false;
    this.docs.splice(idx, 1);
    this._persist();
    return true;
  }
}

module.exports = {
  DocumentStore,
  VALID_ROLES,
  getRole,
  canRead,
  canWrite,
  canManage,
  toSummary,
  toDetail,
};
