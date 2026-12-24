'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { authenticateRequest, isValidUser, listUsers } = require('./lib/auth');
const { plainTextToHtml, markdownToHtml } = require('./lib/sanitize');
const {
  DocumentStore,
  VALID_ROLES,
  canRead,
  canWrite,
  canManage,
  toDetail,
} = require('./lib/store');

const PUBLIC_DIR = path.join(__dirname, 'public');
const MAX_BODY_BYTES = 1024 * 1024; // 1 MB JSON request ceiling
const MAX_IMPORT_BYTES = 200 * 1024; // 200 KB uploaded file limit
const ALLOWED_IMPORT_EXTENSIONS = new Set(['.txt', '.md']);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
};

function sendJson(res, status, payload) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'referrer-policy': 'strict-origin-when-cross-origin',
    'cache-control': 'no-store',
  });
  res.end(JSON.stringify(payload));
}

function sendStatic(res, reqPath) {
  const targetRel = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
  const resolved = path.resolve(PUBLIC_DIR, targetRel);
  if (!resolved.startsWith(PUBLIC_DIR + path.sep) && resolved !== path.join(PUBLIC_DIR, 'index.html')) {
    sendJson(res, 403, { error: 'Forbidden' });
    return;
  }
  if (!fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
    sendJson(res, 404, { error: 'Not found' });
    return;
  }
  const ext = path.extname(resolved).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  res.writeHead(200, {
    'content-type': contentType,
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'referrer-policy': 'strict-origin-when-cross-origin',
    'content-security-policy':
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'",
  });
  fs.createReadStream(resolved).pipe(res);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;

    req.on('data', chunk => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        const err = new Error('Payload too large (1 MB limit)');
        err.status = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (!chunks.length) {
        resolve({});
        return;
      }
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        const parsed = JSON.parse(text);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          const err = new Error('JSON body must be an object');
          err.status = 400;
          reject(err);
          return;
        }
        resolve(parsed);
      } catch {
        const err = new Error('Invalid JSON payload');
        err.status = 400;
        reject(err);
      }
    });

    req.on('error', reject);
  });
}

function validateTitle(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 120) return null;
  return trimmed;
}

function deriveTitleFromFilename(filename) {
  const base = path.basename(filename).replace(/\.(txt|md)$/i, '').trim();
  const clean = base.replace(/[-_]+/g, ' ').trim();
  return (clean || 'Imported document').slice(0, 120);
}

function createServer(options = {}) {
  const filePath = typeof options === 'string'
    ? options
    : (options.dataFile || process.env.DATA_FILE || path.join(__dirname, 'data.json'));
  const seed = typeof options === 'object' && options !== null && typeof options.seed === 'boolean'
    ? options.seed
    : (require.main === module || process.env.SEED_DEMO !== 'false');

  const store = new DocumentStore(filePath, { seed });

  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', 'http://localhost');
      const pathname = decodeURIComponent(url.pathname);

      // Static frontend assets
      if (req.method === 'GET' && !pathname.startsWith('/api/')) {
        sendStatic(res, pathname);
        return;
      }

      // Public health endpoint for deployments & monitoring
      if (req.method === 'GET' && pathname === '/api/health') {
        sendJson(res, 200, { ok: true, service: 'docdesk' });
        return;
      }

      // Public seeded user directory so the account switcher works immediately
      if (req.method === 'GET' && pathname === '/api/users') {
        sendJson(res, 200, { users: listUsers() });
        return;
      }

      // All /api/docs routes require a recognized user header
      const user = authenticateRequest(req);
      if (!user) {
        sendJson(res, 401, { error: 'Unknown user. Select a valid demo account.' });
        return;
      }

      const segments = pathname.split('/').filter(Boolean); // ['api', 'docs', id?, action?, target?]
      if (segments[0] !== 'api' || segments[1] !== 'docs') {
        sendJson(res, 404, { error: 'Not found' });
        return;
      }

      const [, , id, action, targetUser] = segments;

      // GET /api/docs
      if (!id && req.method === 'GET') {
        const query = url.searchParams.get('q') || '';
        sendJson(res, 200, store.listForUser(user.id, query));
        return;
      }

      // POST /api/docs
      if (!id && req.method === 'POST') {
        const body = await readJsonBody(req);
        const title = body.title === undefined ? 'Untitled document' : validateTitle(body.title);
        if (!title) {
          sendJson(res, 400, { error: 'Title must be between 1 and 120 characters.' });
          return;
        }
        if (body.content !== undefined && typeof body.content !== 'string') {
          sendJson(res, 400, { error: 'Document content must be a string.' });
          return;
        }
        const doc = store.create({
          owner: user.id,
          title,
          content: body.content || '<p><br></p>',
        });
        sendJson(res, 201, toDetail(doc, user.id));
        return;
      }

      // POST /api/docs/import
      if (id === 'import' && !action && req.method === 'POST') {
        const body = await readJsonBody(req);
        const filename = typeof body.filename === 'string' ? path.basename(body.filename.trim()) : '';
        const ext = path.extname(filename).toLowerCase();

        if (!filename || !ALLOWED_IMPORT_EXTENSIONS.has(ext)) {
          sendJson(res, 400, {
            error: 'Unsupported file type. Only .txt and .md files can be imported.',
          });
          return;
        }
        if (typeof body.content !== 'string') {
          sendJson(res, 400, { error: 'File content must be UTF-8 text.' });
          return;
        }
        const byteSize = Buffer.byteLength(body.content, 'utf8');
        if (byteSize > MAX_IMPORT_BYTES) {
          sendJson(res, 413, { error: 'File exceeds the 200 KB import limit.' });
          return;
        }
        if (body.content.includes('\u0000')) {
          sendJson(res, 400, { error: 'Binary files are not supported. Upload plain text (.txt or .md).' });
          return;
        }

        const customTitle = body.title !== undefined ? validateTitle(body.title) : null;
        if (body.title !== undefined && !customTitle) {
          sendJson(res, 400, { error: 'Title must be between 1 and 120 characters.' });
          return;
        }

        const html = ext === '.md' ? markdownToHtml(body.content) : plainTextToHtml(body.content);
        const doc = store.create({
          owner: user.id,
          title: customTitle || deriveTitleFromFilename(filename),
          content: html,
          importedFrom: filename,
        });
        sendJson(res, 201, toDetail(doc, user.id));
        return;
      }

      // Remaining routes require an existing document visible to the caller
      const doc = store.findById(id);
      if (!doc || !canRead(doc, user.id)) {
        sendJson(res, 404, { error: 'Document not found' });
        return;
      }

      // GET /api/docs/:id
      if (!action && req.method === 'GET') {
        sendJson(res, 200, toDetail(doc, user.id));
        return;
      }

      // PUT /api/docs/:id
      if (!action && req.method === 'PUT') {
        if (!canWrite(doc, user.id)) {
          sendJson(res, 403, { error: 'You have view-only access to this document.' });
          return;
        }
        const body = await readJsonBody(req);
        const title = validateTitle(body.title);
        if (!title || typeof body.content !== 'string') {
          sendJson(res, 400, { error: 'Title (1-120 characters) and string content are required.' });
          return;
        }
        if (
          body.expectedVersion !== undefined &&
          (!Number.isInteger(body.expectedVersion) || body.expectedVersion !== doc.version)
        ) {
          sendJson(res, 409, {
            error: `This document was updated by ${doc.updatedBy} (version ${doc.version}). Reload to see the latest version.`,
            current: toDetail(doc, user.id),
          });
          return;
        }

        store.update(doc, { title, content: body.content, updatedBy: user.id });
        sendJson(res, 200, toDetail(doc, user.id));
        return;
      }

      // DELETE /api/docs/:id
      if (!action && req.method === 'DELETE') {
        if (!canManage(doc, user.id)) {
          sendJson(res, 403, { error: 'Only the document owner can delete this document.' });
          return;
        }
        store.delete(doc.id);
        sendJson(res, 200, { ok: true, id: doc.id });
        return;
      }

      // POST /api/docs/:id/share
      if (action === 'share' && !targetUser && req.method === 'POST') {
        if (!canManage(doc, user.id)) {
          sendJson(res, 403, { error: 'Only the document owner can manage sharing.' });
          return;
        }
        const body = await readJsonBody(req);
        const grantee = typeof body.user === 'string' ? body.user.trim().toLowerCase() : '';
        const role = body.role === undefined ? 'editor' : String(body.role).trim().toLowerCase();

        if (!isValidUser(grantee) || grantee === doc.owner) {
          sendJson(res, 400, { error: 'Select another valid user to share with.' });
          return;
        }
        if (!VALID_ROLES.has(role)) {
          sendJson(res, 400, { error: 'Role must be either "editor" or "viewer".' });
          return;
        }

        store.setShare(doc, grantee, role);
        sendJson(res, 200, toDetail(doc, user.id));
        return;
      }

      // DELETE /api/docs/:id/share/:targetUser
      if (action === 'share' && targetUser && req.method === 'DELETE') {
        if (!canManage(doc, user.id)) {
          sendJson(res, 403, { error: 'Only the document owner can revoke access.' });
          return;
        }
        const grantee = targetUser.trim().toLowerCase();
        if (!store.removeShare(doc, grantee)) {
          sendJson(res, 404, { error: 'User does not have shared access to this document.' });
          return;
        }
        sendJson(res, 200, toDetail(doc, user.id));
        return;
      }

      sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      if (err && Number.isInteger(err.status)) {
        sendJson(res, err.status, { error: err.message });
        return;
      }
      console.error('[docdesk]', err);
      sendJson(res, 500, { error: 'Internal server error' });
    }
  });
}

module.exports = {
  createServer,
  MAX_IMPORT_BYTES,
  ALLOWED_IMPORT_EXTENSIONS,
};

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  const host = process.env.HOST || '0.0.0.0';
  const server = createServer({ seed: true });
  server.listen(port, host, () => {
    console.log(`DocDesk listening on http://localhost:${port}`);
  });

  const shutdown = () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
