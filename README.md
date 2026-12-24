# DocDesk

A lightweight, full-stack collaborative document editor built for the Ajaia Full Stack Product Engineer assignment. Designed with zero runtime dependencies (Node.js 18+) so setup, review, and deployment are fast and self-contained.

## Quick Start

```bash
npm start   # Starts on http://localhost:3000
npm test    # Runs 8 automated tests (node:test)
```

Requires **Node.js 18 or newer** (no `npm install` packages or paid services needed).

## Seeded Demo Accounts (No Passwords)

Authentication is intentionally mocked with a header-based account switcher so reviewers can test ownership and sharing flows in seconds:

| ID | Name | Role | Starter Documents Visible |
|---|---|---|---|
| `asha` | Asha Rao | Product Lead | Owns *Q1 Product Roadmap*; Editor on *API Migration Checklist*; Viewer on *Editor Design Guidelines* |
| `ben` | Ben Carter | Staff Engineer | Owns *API Migration Checklist*; Editor on *Q1 Product Roadmap* |
| `chitra` | Chitra Nair | Product Designer | Owns *Editor Design Guidelines*; Viewer on *Q1 Product Roadmap* |

### How to Review Sharing & Permissions

1. Open DocDesk as **Asha Rao** and select *Q1 Product Roadmap*.
2. Click **Share** to view existing collaborators, change **Ben** between *Can edit* and *View only*, or click **Remove** to revoke access.
3. Switch the demo user (top right) to **Chitra Nair**:
   - *Q1 Product Roadmap* appears under **Shared with me** with a **View only** pill.
   - The formatting toolbar is hidden, editing is disabled, and direct `PUT` requests return HTTP `403`.
4. Switch to **Ben Carter**, edit a document, and press `Ctrl+S` / `Cmd+S` to save.
5. Open the same document in two browser tabs (one as Asha, one as Ben), save in one tab, then try saving in the other to see optimistic concurrency conflict handling (`409 Conflict` with **Reload latest** or **Save mine as copy**).

## Supported File Import Types

- **Supported:** `.txt` and `.md` (UTF-8 text) up to **200 KB**.
- **Behavior:** Uploading or dragging a file into the sidebar dropzone calls `POST /api/docs/import`, validates the extension, size, and binary content server-side, converts Markdown (`#`/`##`/`###`, bold, italic, strikethrough, inline/fenced code, blockquotes, horizontal rules, bullet/numbered lists) or plain text into safe semantic HTML, and opens it as a new editable document.
- **Not supported:** Binary formats such as `.docx`, `.pdf`, or images (explicitly rejected with HTTP `400` in both the UI and API).

A ready-to-use test file (`sample-notes.md`) is included in the repository root.

## API Overview

| Method | Endpoint | Access | Description |
|---|---|---|---|
| `GET` | `/api/health` | Public | Health check for deployments |
| `GET` | `/api/users` | Public | Seeded demo account directory |
| `GET` | `/api/docs?q=` | Authenticated | List owned & shared documents (supports search) |
| `POST` | `/api/docs` | Authenticated | Create a new document |
| `POST` | `/api/docs/import` | Authenticated | Validate and import `.txt` or `.md` into a new document |
| `GET` | `/api/docs/:id` | Reader+ | Fetch document details with caller's effective role |
| `PUT` | `/api/docs/:id` | Owner / Editor | Update title & sanitized content (`expectedVersion` -> `409` on conflict) |
| `DELETE` | `/api/docs/:id` | Owner only | Permanently delete document |
| `POST` | `/api/docs/:id/share` | Owner only | Grant or update collaborator role (`editor` or `viewer`) |
| `DELETE` | `/api/docs/:id/share/:user` | Owner only | Revoke collaborator access |

All `/api/docs/*` endpoints validate the `x-user` header and enforce server-side access checks on every request.

## Deployment

### Render (included `render.yaml`)
1. Push this repo to GitHub.
2. On [Render](https://render.com), create a **New Web Service** (or Blueprint using `render.yaml`).
3. Build command: `npm install` (no external deps to fetch). Start command: `npm start`.
4. Health check path: `/api/health`.

> **Persistence note:** On ephemeral free-tier hosting without a persistent disk, restarts/redeploys reset `DATA_FILE` and re-seed the 3 starter documents. Attach a persistent disk (or swap `lib/store.js` for Postgres/SQLite) for durable multi-instance hosting.

## Current Status & Tradeoffs

**Working end-to-end:**
- Create, rename, edit, save, reopen, search, and delete documents (with unsaved-changes guard and confirmation modal)
- Rich-text formatting toolbar (Undo/Redo, Normal/H1/H2/H3/Quote, Bold, Italic, Underline, Strikethrough, Bulleted/Numbered lists, Clear formatting, live active-state indicators, word/character count)
- Safe paste sanitization (client + server allowlist)
- `.txt` and `.md` file upload (button + drag-and-drop) with server-side validation and Markdown-to-HTML conversion
- Role-based sharing (`owner`, `editor`, `viewer`), permission updates, and access revocation
- Optimistic concurrency control (`version` + `409 Conflict` UI recovery with reload or save-as-copy)
- Export to Markdown (`.md`) and Print / Save as PDF
- Atomic file-backed persistence with legacy `sharedWith` migration and starter demo workspace
- 8 automated tests via `node:test`

**Intentionally incomplete / out of scope:**
- No real authentication (passwords, OAuth, or signed session cookies)
- No real-time CRDT/WebSocket co-editing or live presence cursors
- No `.docx` / `.pdf` import parsing
- No document version history timeline or inline comments
- File-backed JSON store is single-process only (not suitable for horizontally scaled multi-instance writes)

**Next 2–4 hours:**
1. Swap `lib/store.js` to SQLite (or Postgres via Supabase/Neon) with normalized `documents` and `document_shares` tables.
2. Replace mocked `x-user` header in `lib/auth.js` with signed HTTP-only session cookies and real user registration/login.
3. Add a TipTap/ProseMirror editor engine to replace `contenteditable` + `execCommand` quirks across browsers.
4. Add document revision history (snapshot table + restore) and debounced autosave with offline retry.
