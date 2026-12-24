'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createServer } = require('./server');
const { sanitizeHtml, markdownToHtml, plainTextToHtml } = require('./lib/sanitize');

async function withServer(options, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'docdesk-test-'));
  const dataFile = path.join(dir, 'data.json');
  if (options.initialData !== undefined) {
    fs.writeFileSync(dataFile, JSON.stringify(options.initialData), 'utf8');
  }

  let server;
  let baseUrl;

  const start = async () => {
    server = createServer({ dataFile, seed: Boolean(options.seed) });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  };

  const stop = async () => {
    if (!server) return;
    await new Promise(resolve => server.close(resolve));
    server = null;
  };

  const request = async (urlPath, { method = 'GET', user = 'asha', body, rawBody, headers = {} } = {}) => {
    const reqHeaders = { connection: 'close', ...headers };
    if (user !== null) reqHeaders['x-user'] = user;
    let payload;
    if (rawBody !== undefined) {
      payload = rawBody;
      reqHeaders['content-type'] = 'application/json';
    } else if (body !== undefined) {
      payload = JSON.stringify(body);
      reqHeaders['content-type'] = 'application/json';
    }
    const res = await fetch(`${baseUrl}${urlPath}`, { method, headers: reqHeaders, body: payload });
    const contentType = res.headers.get('content-type') || '';
    const data = contentType.includes('application/json') ? await res.json() : await res.text();
    return { status: res.status, headers: res.headers, data };
  };

  await start();
  try {
    await fn({ request, restart: async () => { await stop(); await start(); }, dataFile });
  } finally {
    await stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('sanitizeHtml strips active tags, bodies, attributes, and comments while keeping formatting', () => {
  const dirty = [
    '<!-- hidden comment -->',
    '<h1 class="x" onclick="alert(1)">Title</h1>',
    '<p style="color:red"><b>Bold</b> and <em>italic</em> and <u>under</u></p>',
    '<script>alert("xss")</script>',
    '<style>body{display:none}</style>',
    '<iframe src="https://evil.example">fallback</iframe>',
    '<svg onload="alert(2)"><circle /></svg>',
    '<img src=x onerror=alert(3)>',
    '<ul><li>Item &lt;1&gt;</li></ul>',
  ].join('');

  const clean = sanitizeHtml(dirty);
  assert.equal(
    clean,
    '<h1>Title</h1><p><b>Bold</b> and <em>italic</em> and <u>under</u></p><ul><li>Item &lt;1&gt;</li></ul>'
  );
  assert.ok(!clean.includes('alert'));
  assert.ok(!clean.includes('onclick'));
  assert.ok(!clean.includes('style='));
});

test('markdownToHtml converts rich structure safely and escapes raw HTML', () => {
  const md = [
    '# Launch Plan',
    '',
    'This has **bold**, *italic*, ~~old~~, and `code`.',
    '',
    '> Keep scope tight.',
    '',
    '- First item',
    '- Second item',
    '',
    '1. Step one',
    '2. Step two',
    '',
    '<script>evil()</script>',
    '',
    '```',
    'const x = "<safe>";',
    '```',
  ].join('\n');

  const html = markdownToHtml(md);
  assert.ok(html.includes('<h1>Launch Plan</h1>'));
  assert.ok(html.includes('<strong>bold</strong>'));
  assert.ok(html.includes('<em>italic</em>'));
  assert.ok(html.includes('<s>old</s>'));
  assert.ok(html.includes('<code>code</code>'));
  assert.ok(html.includes('<blockquote>Keep scope tight.</blockquote>'));
  assert.ok(html.includes('<ul><li>First item</li><li>Second item</li></ul>'));
  assert.ok(html.includes('<ol><li>Step one</li><li>Step two</li></ol>'));
  assert.ok(html.includes('<pre><code>const x = &quot;&lt;safe&gt;&quot;;</code></pre>'));
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('&lt;script&gt;evil()&lt;/script&gt;'));
});

test('plainTextToHtml preserves line breaks and escapes angle brackets', () => {
  const html = plainTextToHtml('Line <1>\n\nLine 2');
  assert.equal(html, '<p>Line &lt;1&gt;</p><p><br></p><p>Line 2</p>');
});

test('auth, validation, health check, and static asset security', async () => {
  await withServer({ seed: false }, async ({ request }) => {
    const health = await request('/api/health', { user: null });
    assert.equal(health.status, 200);
    assert.equal(health.data.ok, true);

    const noAuth = await request('/api/docs', { user: null });
    assert.equal(noAuth.status, 401);

    const badUser = await request('/api/docs', { user: 'mallory' });
    assert.equal(badUser.status, 401);

    const badJson = await request('/api/docs', { method: 'POST', rawBody: '{broken' });
    assert.equal(badJson.status, 400);

    const emptyTitle = await request('/api/docs', { method: 'POST', body: { title: '   ' } });
    assert.equal(emptyTitle.status, 400);

    const page = await request('/', { user: null });
    assert.equal(page.status, 200);
    assert.ok(page.headers.get('content-security-policy'));
    assert.equal(page.headers.get('x-content-type-options'), 'nosniff');

    const traversal = await request('/..%2fserver.js', { user: null });
    assert.ok(traversal.status === 403 || traversal.status === 404);
  });
});

test('full sharing RBAC lifecycle, revoke, and owner-only delete', async () => {
  await withServer({ seed: false }, async ({ request }) => {
    // Asha creates a document
    const created = await request('/api/docs', {
      method: 'POST',
      user: 'asha',
      body: { title: 'Spec', content: '<p onclick="x()">Draft</p><script>bad()</script>' },
    });
    assert.equal(created.status, 201);
    assert.equal(created.data.content, '<p>Draft</p>');
    assert.equal(created.data.role, 'owner');
    const docId = created.data.id;

    // Non-collaborators cannot view or modify
    assert.equal((await request(`/api/docs/${docId}`, { user: 'ben' })).status, 404);
    assert.equal((await request(`/api/docs/${docId}`, { user: 'chitra' })).status, 404);

    // Owner cannot share with self or invalid role
    assert.equal(
      (await request(`/api/docs/${docId}/share`, { method: 'POST', user: 'asha', body: { user: 'asha' } })).status,
      400
    );
    assert.equal(
      (await request(`/api/docs/${docId}/share`, {
        method: 'POST',
        user: 'asha',
        body: { user: 'ben', role: 'admin' },
      })).status,
      400
    );

    // Share with Ben as editor and Chitra as viewer
    const sharedBen = await request(`/api/docs/${docId}/share`, {
      method: 'POST',
      user: 'asha',
      body: { user: 'ben', role: 'editor' },
    });
    assert.equal(sharedBen.status, 200);
    assert.equal(sharedBen.data.shares.ben, 'editor');

    await request(`/api/docs/${docId}/share`, {
      method: 'POST',
      user: 'asha',
      body: { user: 'chitra', role: 'viewer' },
    });

    // Viewer can read but cannot write, share, or delete
    const chitraRead = await request(`/api/docs/${docId}`, { user: 'chitra' });
    assert.equal(chitraRead.status, 200);
    assert.equal(chitraRead.data.role, 'viewer');

    const chitraWrite = await request(`/api/docs/${docId}`, {
      method: 'PUT',
      user: 'chitra',
      body: { title: 'Hacked', content: '<p>no</p>', expectedVersion: chitraRead.data.version },
    });
    assert.equal(chitraWrite.status, 403);

    // Editor can write, but cannot share, revoke, or delete
    const benEdit = await request(`/api/docs/${docId}`, {
      method: 'PUT',
      user: 'ben',
      body: { title: 'Spec v2', content: '<p>Edited by Ben</p>', expectedVersion: 1 },
    });
    assert.equal(benEdit.status, 200);
    assert.equal(benEdit.data.version, 2);
    assert.equal(benEdit.data.updatedBy, 'ben');

    assert.equal(
      (await request(`/api/docs/${docId}/share`, { method: 'POST', user: 'ben', body: { user: 'chitra', role: 'editor' } })).status,
      403
    );
    assert.equal(
      (await request(`/api/docs/${docId}/share/chitra`, { method: 'DELETE', user: 'ben' })).status,
      403
    );
    assert.equal((await request(`/api/docs/${docId}`, { method: 'DELETE', user: 'ben' })).status, 403);

    // Search filters visible documents
    const searchHit = await request('/api/docs?q=Spec', { user: 'ben' });
    assert.equal(searchHit.data.length, 1);
    const searchMiss = await request('/api/docs?q=nonexistent', { user: 'ben' });
    assert.equal(searchMiss.data.length, 0);

    // Owner revokes Ben's access -> Ben immediately gets 404
    const revoked = await request(`/api/docs/${docId}/share/ben`, { method: 'DELETE', user: 'asha' });
    assert.equal(revoked.status, 200);
    assert.equal((await request(`/api/docs/${docId}`, { user: 'ben' })).status, 404);

    // Owner deletes document
    const deleted = await request(`/api/docs/${docId}`, { method: 'DELETE', user: 'asha' });
    assert.equal(deleted.status, 200);
    assert.equal((await request(`/api/docs/${docId}`, { user: 'asha' })).status, 404);
    assert.equal((await request(`/api/docs/${docId}`, { user: 'chitra' })).status, 404);
  });
});

test('optimistic concurrency rejects stale writes with 409 and latest doc', async () => {
  await withServer({ seed: false }, async ({ request }) => {
    const created = await request('/api/docs', {
      method: 'POST',
      user: 'asha',
      body: { title: 'Notes', content: '<p>v1</p>' },
    });
    const id = created.data.id;
    await request(`/api/docs/${id}/share`, {
      method: 'POST',
      user: 'asha',
      body: { user: 'ben', role: 'editor' },
    });

    // Both read version 1; Asha saves first (now v2)
    const ashaSave = await request(`/api/docs/${id}`, {
      method: 'PUT',
      user: 'asha',
      body: { title: 'Notes', content: '<p>v2 by Asha</p>', expectedVersion: 1 },
    });
    assert.equal(ashaSave.status, 200);
    assert.equal(ashaSave.data.version, 2);

    // Ben tries to save against stale version 1 -> 409 Conflict
    const benStale = await request(`/api/docs/${id}`, {
      method: 'PUT',
      user: 'ben',
      body: { title: 'Notes', content: '<p>stale by Ben</p>', expectedVersion: 1 },
    });
    assert.equal(benStale.status, 409);
    assert.equal(benStale.data.current.version, 2);
    assert.equal(benStale.data.current.content, '<p>v2 by Asha</p>');
  });
});

test('file import validates extension, size, binary data, and converts Markdown', async () => {
  await withServer({ seed: false }, async ({ request }) => {
    const badExt = await request('/api/docs/import', {
      method: 'POST',
      body: { filename: 'report.docx', content: 'hello' },
    });
    assert.equal(badExt.status, 400);

    const tooBig = await request('/api/docs/import', {
      method: 'POST',
      body: { filename: 'huge.txt', content: 'a'.repeat(205 * 1024) },
    });
    assert.equal(tooBig.status, 413);

    const binary = await request('/api/docs/import', {
      method: 'POST',
      body: { filename: 'weird.txt', content: 'abc\u0000def' },
    });
    assert.equal(binary.status, 400);

    const importedMd = await request('/api/docs/import', {
      method: 'POST',
      body: { filename: 'release-notes.md', content: '# Release 1.0\n\n- **Ship** fast\n- Stay safe' },
    });
    assert.equal(importedMd.status, 201);
    assert.equal(importedMd.data.title, 'release notes');
    assert.equal(importedMd.data.importedFrom, 'release-notes.md');
    assert.ok(importedMd.data.content.includes('<h1>Release 1.0</h1>'));
    assert.ok(importedMd.data.content.includes('<strong>Ship</strong>'));

    const importedTxt = await request('/api/docs/import', {
      method: 'POST',
      body: { filename: 'meeting.txt', content: 'Agenda item <1>\nAgenda item 2' },
    });
    assert.equal(importedTxt.status, 201);
    assert.equal(importedTxt.data.content, '<p>Agenda item &lt;1&gt;</p><p>Agenda item 2</p>');
  });
});

test('persistence survives restart and migrates legacy sharedWith format', async () => {
  const legacyDoc = [
    {
      id: 'legacy-1',
      title: 'Legacy Plan',
      content: '<b>Old format</b>',
      owner: 'asha',
      sharedWith: ['ben'],
    },
  ];

  await withServer({ seed: false, initialData: legacyDoc }, async ({ request, restart }) => {
    const benDoc = await request('/api/docs/legacy-1', { user: 'ben' });
    assert.equal(benDoc.status, 200);
    assert.equal(benDoc.data.role, 'editor');
    assert.equal(benDoc.data.shares.ben, 'editor');

    await request('/api/docs/legacy-1', {
      method: 'PUT',
      user: 'ben',
      body: { title: 'Legacy Plan Updated', content: '<b>Still here</b>', expectedVersion: 1 },
    });

    await restart();

    const afterRestart = await request('/api/docs/legacy-1', { user: 'ben' });
    assert.equal(afterRestart.status, 200);
    assert.equal(afterRestart.data.title, 'Legacy Plan Updated');
    assert.equal(afterRestart.data.version, 2);
  });
});
