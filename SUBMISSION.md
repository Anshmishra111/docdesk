# Submission Checklist

## Included Files
- `server.js` — HTTP server, REST API router, security headers, static asset serving
- `lib/auth.js` — Seeded demo user directory and authentication boundary
- `lib/sanitize.js` — Allowlist HTML sanitizer, plain-text converter, Markdown-to-HTML converter
- `lib/store.js` — Atomic JSON document store, RBAC helpers, v1 schema migration, demo seeding
- `public/index.html` — Semantic app layout, toolbar, editor canvas, and modals
- `public/styles.css` — Responsive UI styling and print-to-PDF stylesheet
- `public/app.js` — Client state, editor commands, paste sanitization, Markdown export
- `test.js` — 8 automated tests (`node:test`)
- `package.json` — Scripts (`npm start`, `npm test`) and Node 18+ engine constraint
- `render.yaml` — One-click Render free-tier deployment config
- `sample-notes.md` — Sample Markdown file to test drag-and-drop import
- `README.md` — Local setup, run instructions, API overview, deployment guide, status & next steps
- `ARCHITECTURE.md` — Architecture decisions, tradeoffs, and deprioritized scope
- `AI_WORKFLOW.md` — AI tools used, outputs changed/rejected, and verification steps
- `SUBMISSION.md` — This inventory file
- `video.txt` — Walkthrough video URL (update after uploading `docdesk-walkthrough.mp4`)
- `docdesk-walkthrough.mp4` — 4:01 narrated walkthrough video (1280×720 H.264/AAC, AI voiceover `en-US-GuyNeural`, live app captures + architecture/AI workflow slides)

## External Links (Fill Before Submitting)
- **Live URL:** `TODO: paste deployed URL (e.g., Render / Railway)`
- **Walkthrough Video URL:** https://drive.google.com/file/d/1f6PI5eJQU7hRiqxh8DeZvA-v2CjdDWMq/view *(set sharing to "Anyone with the link can view" before submitting)*
- **Google Drive Folder:** `TODO: paste shared folder link`

## Test Accounts (Seeded, No Passwords)
- `asha` — Asha Rao (Product Lead)
- `ben` — Ben Carter (Staff Engineer)
- `chitra` — Chitra Nair (Product Designer)

## Quick Status Summary
- **Working:** Full document CRUD, rich-text formatting toolbar with active states, safe paste sanitization, `.txt`/`.md` import (button + drag-and-drop) with Markdown conversion, role-based sharing (`owner`, `editor`, `viewer`) + revoke, optimistic concurrency (`409` recovery banner), search, Export to Markdown & Print/PDF, persistent storage with starter seed data, 8 passing automated tests.
- **Incomplete / Intentional Cuts:** No real auth/passwords, no real-time WebSocket/CRDT presence, no `.docx`/`.pdf` parsing, no version history timeline, single-instance JSON file storage.
- **Next 2–4 Hours:** SQLite/Postgres storage adapter, real session auth, TipTap editor replacement, and version history snapshots.
