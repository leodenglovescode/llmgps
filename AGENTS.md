# AGENTS.md

Entry point for coding agents working in llmgps. This is deliberately short.
**[CONTRIBUTING.md](CONTRIBUTING.md) is the full guide** — read it before making changes.

llmgps is a self-hosted Next.js 16 / React 19 app that sends one question to several LLM
providers, optionally gives them shared web-search evidence, lets them debate disagreements, and
synthesizes a final answer. Single-owner, local encrypted SQLite, no external llmgps service.

## Start here

- Read [CONTRIBUTING.md](CONTRIBUTING.md), then [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
- Read `CLAUDE.md` if it exists in your checkout (git-ignored, local Claude Code briefing).
- Inspect the implementation for your task. `src/lib/gps.ts` (~1.8k lines) and
  `src/components/llmgps-shell.tsx` (~3.5k lines) carry most of the behaviour — open them, don't
  work from a summary.
- **Implementation is the source of truth when docs disagree.** Correct the stale doc as part of
  your change.
- Run `git status` first; leave unrelated uncommitted work alone.

## Repository invariants

Each of these is a real trap in this codebase, not general advice.

1. **`encryptSecrets()` and `decryptSecrets()` in `src/lib/server-state.ts` enumerate every
   `OwnerSecrets` field by hand.** An optional field added to the type but missing from either
   function produces **no TypeScript error** and silently fails to persist. Edit both.
2. **A setting spans ~7 files**: `app-config.ts` (type + `sanitize*` + `AppStatusPayload`) →
   `server-state.ts` (`OwnerSecrets`, `SettingsUpdate`, encrypt, decrypt, `readStore`,
   `writeOwner`, `getAppStatus`, `initializeOwner`, `saveOwnerSettings`, `getExecutionSettings`) →
   `api/settings/route.ts` → `llmgps-shell.tsx` → both locale files. See the checklist in
   CONTRIBUTING.md.
3. **Locale key parity is type-enforced.** `src/lib/locales/en.ts` defines `Locale`;
   `src/lib/locales/zh.ts` is typed as `Locale`. A missing or misnamed key is a build error.
4. **The GPS stream is NDJSON, one `GpsStreamEvent` per line.** Producer: `src/lib/gps.ts` +
   `src/app/api/gps/route.ts`. Consumer: `src/components/llmgps-shell.tsx`. Event types:
   `progress`, `thinking`, `outputPreview`, `opinion`, `webSearchResults`, `compressed`, `result`,
   `synthesisError`, `error`. Renaming or reshaping one is breaking — change both sides together.
5. **Do not make live paid API calls to validate work** unless explicitly asked. A Debate run with
   5 responders costs up to ~19 model calls.
6. **`runSynthesisOnly` / `POST /api/gps/synthesize` exists so a failed synthesis doesn't force a
   full re-run.** The `synthesisError` event carries the partial payload that makes this possible.
   Don't break that path.
7. **Ollama and proxy special cases**: `proxyFor(model)` returns `undefined` for Ollama when
   `ollamaBypassProxy` is set. Ollama uses a 30s *idle* timeout (reset per chunk); other providers
   use a 120s total timeout. All provider HTTP goes through `proxyFetch(url, options, proxyUrl)`.
8. **Server-only modules**: `server-state.ts`, `session.ts`, `server-auth.ts`, `logger.ts` all
   `import "server-only"`. Shared client/server code belongs in `app-config.ts`, `llm.ts` or
   `chat-history.ts`.
9. **Provider API keys never reach the client.** `getAppStatus()` returns `configuredProviders`,
   not keys. Keys are injected server-side by the route handler from `getExecutionSettings()`.
10. **Selectable models come only from user-defined `customModels`**, not from
    `PROVIDER_PRESETS[].models`. That is deliberate. `toggleResponderModel` enforces one responder
    per provider, max 5.
11. **Graceful degradation is a feature.** Responder, search, compression and memory-relevance
    failures are non-fatal by design. Only zero surviving opinions aborts a run.
12. **The agent service is a security boundary.** `agent-service/` runs the Claude Code and Codex
    subprocesses in its own container precisely so a prompt injection cannot reach llmgps's
    secrets. Never give it `/data`, `LLMGPS_DATA_KEY`, or provider API keys; never publish its
    port to the host; never spawn those CLIs from llmgps itself.

    **The two providers do not have equal tool lockdowns — do not treat them as equivalent.**
    Claude Code's `--tools ""` is a real allowlist reset, verified with canary tests to block file
    reads, Bash, and Agent-subagent access. Codex has no equivalent single switch: its
    `sandboxMode: "read-only"` blocks writes, not command execution (`whoami` was verified to run
    and return real output under it), and disabling its shell tool alone was verified insufficient
    — it read a local file through its web-search tool's `file://` handling instead. What ships is
    best-effort (shell + web-search off, network off, read-only sandbox), not a "no commands"
    guarantee; Codex's real boundary is the container itself, not the tool lockdown.

    When verifying either one, note that the model **confabulates tool use** — it will claim
    success (or invent plausible-looking output) with no tools at all, in both directions. Test
    with an unguessable canary and check the filesystem, never the model's reply. See
    `agent-service/README.md`.
13. **Never commit** `.llmgps-data.sqlite*`, `.llmgps-data.key`, `logs/`, or any real API key.

## Validation

Real commands in this repo (Node 22 required — the app uses `node:sqlite`):

```bash
npm install
npm run lint        # ESLint (what CI runs)
npx tsc --noEmit    # type-check; there is no typecheck script
npm run build       # production build (what CI runs)
npm run dev         # dev server on :3000
```

There is **no test framework and no `npm test`**. `package.json` defines exactly `dev`, `build`,
`start`, `lint`. Do not invent scripts.

## Scope discipline

- Don't modify files unrelated to the task.
- Don't rewrite architecture as part of a small change. Refactors are their own PR.
- Don't add dependencies without a stated reason — documentation and config work never needs one.
- Prefer the smallest coherent change; report files changed and checks actually run.

Full guidance, checklists and contribution areas: **[CONTRIBUTING.md](CONTRIBUTING.md)**.
