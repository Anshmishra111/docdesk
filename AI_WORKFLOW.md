# AI Workflow Note

## Tools Used
- **Claude:** Generated the initial bare-bones single-file prototype (`server.js`, minimal `public/index.html`, and 1 smoke test) to explore the minimal surface area.
- **Antigravity (Gemini):** Used to audit the draft, refactor it into clean modular backend/frontend layers, expand security and concurrency safeguards, design the responsive UI, author the expanded test suite, and verify runtime behavior.

## Where AI Materially Sped Up Work
- **Scaffolding & refactoring:** Splitting the original single-file draft into clean `lib/auth.js`, `lib/sanitize.js`, `lib/store.js`, `public/styles.css`, and `public/app.js` modules.
- **Markdown importer & sanitizer:** Implementing a zero-dependency Markdown-to-HTML converter with escaped inline handling and defense-in-depth sanitization.
- **UI polish:** Building accessible modals (Share, Delete, Unsaved Changes), responsive sidebar behavior, active formatting-state tracking, and a print-to-PDF stylesheet.
- **Automated testing:** Writing 8 focused `node:test` integration and unit tests covering RBAC, XSS filtering, optimistic concurrency, import validation, and persistence migration.

## What AI-Generated Output I Changed or Rejected
1. **Rejected the minified single-file draft:** The first pass packed the entire server into 60 dense lines and the UI into 77 cramped lines with browser `confirm()` dialogs, no collaborator list, and no ability to revoke access or search. Refactored for readability, maintainability, and real product UX.
2. **Fixed the regex HTML sanitizer flaw:** The initial draft stripped `<script>` tags but left the script body text behind (`bad()`) and ignored `<style>`, `<iframe>`, `<svg>`, and HTML comments. Replaced it with a tag-and-body dropper plus strict attribute-stripping allowlist and CSP headers.
3. **Rejected silent last-write-wins saves:** The draft allowed two editors to silently overwrite each other. Added monotonic `version` numbers, server-side `expectedVersion` checks returning `409 Conflict`, and non-destructive UI recovery (**Reload latest** / **Save mine as copy**).
4. **Expanded basic sharing to explicit roles + revocation:** The draft dropdown even showed users who already had access and never displayed who could view the document. Upgraded to `owner` / `editor` / `viewer` roles with live updates and `DELETE /api/docs/:id/share/:user` revocation.
5. **Caught a subtle client account-switcher state bug:** Verified the `unsavedModal` flow when switching demo users and ensured `$('userSelect').value` explicitly updates inside the confirmed callback.
6. **Corrected an overly strict Markdown test assertion:** Our first test expected `<script>evil()</script>` in Markdown to disappear completely; actually, the importer intentionally HTML-escapes raw HTML so it displays safely as literal text (`&lt;script&gt;evil()&lt;/script&gt;`). Updated the test to assert escaping rather than deletion.
7. **Kept zero dependencies & avoided over-engineering:** Deliberately rejected adding React/Vite/TipTap/Postgres setup overhead inside the 4–6 hour timebox so reviewers can boot and inspect the app in seconds.

## How Correctness, UX, and Reliability Were Verified
- **Static syntax checks:** Ran `node --check` on `server.js`, `lib/auth.js`, `lib/sanitize.js`, `lib/store.js`, and `public/app.js`.
- **Automated tests:** Ran `npm test` — all 8 suites passed (sanitizer, Markdown converter, plain-text converter, auth/validation/CSP, full RBAC lifecycle + revoke + owner-only delete, optimistic concurrency `409`, file import limits & rejection, persistence restart + v1 schema migration).
- **Live HTTP smoke test:** Booted a seeded server on an ephemeral port and verified HTTP `200` responses for static assets, `/api/health`, `/api/users`, and role-filtered `/api/docs` for `asha`, `ben`, and `chitra`.
- **Manual walkthrough:** `[Add your browser name & quick checklist notes after clicking through the deployed URL and recording your video.]`
