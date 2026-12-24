# Architecture Note

## Core Design Goal
Deliver a reliable, coherent, full-stack document workflow within a tight 4–6 hour timebox—prioritizing depth in editing, safe file import, access control, and conflict handling over broad but fragile feature sprawl.

## Component Layout

```
server.js            HTTP router, static asset handler (CSP + security headers), API validation
lib/
  auth.js            Seeded account directory & request authentication boundary (x-user header)
  sanitize.js        Strict allowlist HTML sanitizer, plain-text converter, safe Markdown importer
  store.js           Document repository, RBAC helpers, atomic JSON persistence, demo seeding
public/
  index.html         Semantic shell, toolbar, paper canvas, share/delete/unsaved modals
  styles.css         Responsive SaaS-inspired styling, print-to-PDF stylesheet
  app.js             Client state, formatting toolbar sync, paste sanitizer, Markdown export
test.js              8 automated tests using Node's built-in test runner
```

## Key Technical Decisions & Tradeoffs

### 1. Zero-dependency Node.js backend (`http` + `node:test`)
- **Why:** Reviewers can run `npm start` and `npm test` immediately with Node 18+—no native binary compiles, database daemons, or paid services.
- **Tradeoff:** Routing and body parsing are hand-rolled (~250 lines). For a larger codebase, Express/Fastify plus Zod validation would cut boilerplate.

### 2. Modular atomic JSON store (`lib/store.js`)
- **Why:** Writes go to a temp file (`pid` + random suffix) and atomically replace `data.json`, with a Windows `EPERM`/`EBUSY` fallback copy-and-unlink. Includes seamless migration from v1 `sharedWith: []` arrays to `shares: { userId: role }`.
- **Tradeoff:** Single-process only. Isolating storage behind `DocumentStore` keeps a future swap to SQLite or Postgres localized to one module.

### 3. Strict allowlist sanitization & safe Markdown import (`lib/sanitize.js`)
- **Why:** Shared HTML documents are a classic stored-XSS vector. Instead of relying on client-side escaping, the server strips comments, removes active tags (`<script>`, `<style>`, `<iframe>`, `<svg>`, `<object>`, `<embed>`) **including their bodies**, allowlists semantic formatting tags only, strips **all** attributes, and escapes stray angle brackets.
- **Import flow:** `.md` files are converted server-side on escaped text before sanitization, so raw HTML inside uploaded Markdown renders visibly as escaped text instead of executing.
- **Client defense-in-depth:** `public/app.js` also sanitizes pasted HTML and the server serves a strict `Content-Security-Policy` (`script-src 'self'`).

### 4. Server-enforced RBAC sharing (`owner`, `editor`, `viewer`)
- **Why:** Hiding buttons in the UI is not access control. Every API route verifies the caller's role on the server:
  - Non-members receive `404` (avoids leaking document existence).
  - Viewers receive `200` on `GET` and `403` on `PUT`.
  - Editors can read and write, but receive `403` on share, revoke, and delete routes.
  - Owners can manage sharing and delete.
- **Tradeoff:** The `x-user` header is intentionally mocked for reviewer convenience and is **not** production authentication. Replacing `authenticateRequest()` in `lib/auth.js` with signed session cookies/JWT secures the entire surface.

### 5. Optimistic concurrency control (`version` + `409 Conflict`)
- **Why:** In a collaborative editor, silent last-write-wins overwrites destroy teammate edits. Every `PUT` accepts `expectedVersion`. If another user saved first, the server rejects the stale save with `409 Conflict` and returns the latest document snapshot. The UI surfaces a non-destructive banner letting the user either **Reload latest** or **Save mine as copy**.

### 6. Native `contenteditable` editor with synced toolbar
- **Why:** Supports headings, blockquotes, bold/italic/underline/strikethrough, bulleted/numbered lists, undo/redo, and safe paste without pulling in hundreds of KB of build tooling.
- **Tradeoff:** `document.execCommand` is deprecated and has minor cross-browser differences. For production, I would replace the editor surface with TipTap (ProseMirror) while keeping the same REST API and HTML sanitization contract.

## What Was Deliberately Deprioritized
- Real-time CRDT/WebSocket co-editing (high complexity; optimistic versioning covers the key data-loss risk within scope)
- Binary `.docx`/`.pdf` parsing (heavy dependencies; `.txt`/`.md` delivers a clean, reliable import flow)
- Full password/OAuth authentication (adds friction for reviewers; isolated behind `lib/auth.js` for clean upgrade)
- Comments, suggestion mode, and revision timeline
