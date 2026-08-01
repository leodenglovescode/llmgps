# Contributing to llmgps

Thanks for looking. This document is the canonical contributor guide for llmgps. It is written to
be useful to both human contributors and coding agents (Claude Code, Codex, Cursor, and friends) —
concrete enough that someone starting with no context can make a safe, scoped change.

If you only read one other file, read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

---

## Project philosophy

These principles are descriptive — they reflect how the code is actually built today.

- **Self-hosted.** There is no llmgps service. One deployment, one owner account, one local
  SQLite file. Nothing should introduce a dependency on a llmgps-operated backend.
- **Multi-model by default.** The interesting paths involve several heterogeneous providers
  answering the same question. Features should not silently assume a single provider.
- **Shared evidence.** Web retrieval happens once, centrally, and the same evidence block goes to
  every responder. Per-model retrieval would reintroduce exactly the inconsistency the project
  exists to remove.
- **Independent opinions before deliberation.** Responders do not see each other's answers in the
  first round. Preserve that ordering.
- **Graceful degradation where practical.** A failing responder, a failing search, a failing
  compression step or a failing relevance check should not kill the run. Only a total responder
  wipeout (`opinions.length === 0`) is fatal.
- **Provider-neutral abstractions where practical.** Providers are described by data
  (`PROVIDER_PRESETS`) and grouped into four request shapes. Prefer extending a shape over adding
  a provider-specific branch in the workflow.
- **Local-first handling of sensitive configuration.** API keys and settings live in one encrypted
  blob on the server. They are not sent to the client, and provider keys are never echoed back in
  API responses.
- **Cost awareness.** Every extra model call is real money for the person running this. Avoid
  adding calls that are not clearly worth their cost, and preserve the paths that let expensive
  work be reused instead of repeated.

---

## Before you change anything

1. Read [README.md](README.md) for what the project is and how the three modes differ.
2. Read this file.
3. If you are a coding agent, also read [AGENTS.md](AGENTS.md), and `CLAUDE.md` if it exists in
   your checkout (it is a local, git-ignored Claude Code briefing file — treat it as a hint, not
   as authority).
4. **Inspect the implementation you are about to touch.** Open the actual file. The workflow in
   `src/lib/gps.ts` is 1700+ lines and has more branches than any summary of it.
5. Run `git status`. This repo is developed locally; there may be unrelated uncommitted work.
   Do not stage, revert, or "clean up" files you did not change.
6. **Implementation beats documentation.** If this file, the README, or `CLAUDE.md` disagrees with
   the code, the code is right — and fixing the stale doc is a welcome part of your PR.

---

## Development setup

**Requirements:** Node.js 22. The app imports the built-in `node:sqlite` module; CI and the
Docker image both run Node 22.

```bash
npm install          # install dependencies
npm run dev          # start the dev server on http://localhost:3000
npm run build        # production build (this is what CI runs)
npm run start        # serve a production build
npm run lint         # ESLint via eslint-config-next
npx tsc --noEmit     # type-check (no npm script exists for this)
```

There is **no test script and no test framework configured**. `package.json` defines exactly
four scripts: `dev`, `build`, `start`, `lint`. Do not reference a `npm test` or `npm run
typecheck` command in docs or CI — they do not exist. Adding a test setup is itself a welcome
contribution (see [Potential contribution areas](#potential-contribution-areas)).

**What CI actually checks** (`.github/workflows/docker-publish.yml`): `npm ci`, `npm run lint`,
`npm run build`, then a Docker build. Markdown-only changes are skipped via `paths-ignore`.

**First run:** open the app, create the owner account (username + password), then add provider API
keys *and* model IDs under Settings. Nothing is selectable until you add at least one model —
there is no built-in model picker list (see [Model selection](#model-selection)).

**Local state files** (`.llmgps-data.sqlite*`, `.llmgps-data.key`, `logs/`) are git-ignored. Never
commit them; they contain your encrypted keys and your chat history.

---

## Architecture overview

Every path below was verified against the current tree.

### Server / shared libraries

| File | Owns |
| --- | --- |
| `src/lib/gps.ts` | The whole orchestration workflow: provider request implementations, web retrieval, responder fan-out, consensus checking, debate rounds, compression, synthesis, and the synthesis-only retry. The heart of the project. |
| `src/lib/llm.ts` | Provider catalogue (`PROVIDER_PRESETS`), `ProviderId` union, request-shape classification, shared prompt constants (`GPS_OPINION_SUFFIX`, `GPS_SYNTHESIS_PROMPT`, `GPS_CONSENSUS_CHECK_PROMPT`), and `ModelSelection` helpers. |
| `src/lib/server-state.ts` | Everything persistent: SQLite schema, AES-256-GCM encrypt/decrypt of the owner secrets blob, password hashing, settings read/write, execution-settings resolution, and conversation history CRUD. `import "server-only"`. |
| `src/lib/app-config.ts` | Shared config *types* and their `sanitize*` functions (proxy, Ollama, web search, compression, thinking, memories, routing preferences, custom endpoint), plus `AppStatusPayload`. Imported by both server and client. |
| `src/lib/chat-history.ts` | Types and sanitizers for persisted conversations (`ConversationMessage`, `ConversationRecord`, `sanitizeGpsResponsePayload`). |
| `src/lib/session.ts` | HMAC-signed session token creation/verification. `import "server-only"`. |
| `src/lib/server-auth.ts` | `getAuthenticatedUsername(request)` — the one auth check every protected route calls. |
| `src/lib/logger.ts` | File logger under `LLMGPS_LOG_DIR` (default `./logs`), one file per day, 1-day retention. |
| `src/lib/locales/` | `en.ts` (source of truth), `zh.ts`, and `index.ts` (language detection/resolution). |

### API routes

| Route | Owns |
| --- | --- |
| `src/app/api/gps/route.ts` | The main entry point. Merges the client payload with server-side execution settings and streams `runGpsWorkflowStreaming` back as **NDJSON**. |
| `src/app/api/gps/synthesize/route.ts` | Synthesis-only retry. Takes stored opinions and re-runs just the synthesizer. |
| `src/app/api/settings/route.ts` | `GET` returns `AppStatusPayload`; `POST` sanitizes a `SettingsPayload` and saves it. |
| `src/app/api/app/status/route.ts` | Unauthenticated-safe status probe used on boot. |
| `src/app/api/conversations/route.ts`, `src/app/api/conversations/[conversationId]/route.ts` | Chat history list / read / write / delete. |
| `src/app/api/auth/setup|login|logout|onboarding/route.ts` | Owner bootstrap, login, logout, and dismissing the first-run API-key prompt. |
| `src/app/api/ollama/tags/route.ts` | Proxies `GET {ollamaBaseUrl}/api/tags` so the UI can list locally installed models. |

### Client

| File | Owns |
| --- | --- |
| `src/components/llmgps-shell.tsx` | The entire SPA: chat, streaming NDJSON consumption, settings UI, history sidebar, model selection, and all client state. ~3.5k lines, `"use client"`. Decomposing it is an open contribution area — but do it as its own PR, not bundled with a feature. |
| `src/app/page.tsx`, `src/app/layout.tsx`, `src/app/globals.css` | App shell, fonts, Tailwind entry point. |

---

## Core workflow

This describes `runGpsWorkflowStreaming` in `src/lib/gps.ts` — the function the app actually uses.
(`runGpsWorkflow` is a non-streaming variant of the same idea; it does **not** implement debate,
compression or rolling context. Treat streaming as the primary path.)

1. **Validation** — `ensureValidRequest`: at least one message, 1–5 responder models, and a
   synthesizer when `gpsMode` is on.
2. **Proxy resolution** — a `proxyFor(model)` closure returns `undefined` for Ollama models when
   `ollamaBypassProxy` is set, otherwise `payload.proxyUrl`.
3. **Message cleanup** — non-user/assistant roles and empty messages are dropped; content trimmed.
4. **Memory relevance (optional)** — if memories were sent and a synthesizer exists, the
   synthesizer is asked `YES`/`NO` whether the memories are relevant to this question. On error it
   **fails open** (injects anyway). This costs one extra model call per run.
5. **Memory injection (optional)** — relevant memories are prepended *inside* the last user
   message under a `[Personal context — keep in mind throughout]` header. They are not a separate
   message pair.
6. **Rolling context (optional)** — when `compressionConfig.rollingContext` is on and a previous
   compressed summary exists, the conversation is *replaced* by `[previous summary] → ack → new
   question`. This is a substitution, not an addition.
7. **Web retrieval (optional)** — `maybeInjectWebSearch`: generate up to 5 queries with the
   search-query model (falling back to the raw question), query Brave or Tavily **sequentially**,
   deduplicate results by URL, and prepend one dated evidence block as a user/assistant pair.
   Any failure returns the messages unchanged. Emits a `webSearchResults` event.
8. **Single mode short-circuit** — if neither `gpsMode` nor `debateMode` is set, the first
   responder answers and the workflow returns a `single` result. No synthesis.
9. **Responder fan-out** — every responder is started concurrently against the same
   `opinionMessages` (the last user message gets `GPS_OPINION_SUFFIX` appended). Deltas are
   funnelled through `createFanOutQueue` so `thinking` and `outputPreview` events interleave live.
   Individual failures are collected into `failures[]`; **all** responders failing throws `502`.
10. **Debate loop** — only when `debateMode` is on *and* more than one opinion survived. Up to
    `MAX_DEBATE_ROUNDS = 2`:
    - **Consensus check** (`checkConsensus`): the synthesizer sees all opinions and returns
      `YES`/`NO`. `YES` breaks the loop. A thrown error is treated as `NO`.
    - Before **round 2 only**, and only if search is enabled and keyed, retrieval re-runs to give
      the round fresher evidence. Failure here is non-fatal.
    - Each model is shown the other models' current answers and asked to address disagreements
      point-by-point. Round failures are logged and appended to `failures[]`, and the round's
      surviving answers replace the current opinions.
11. **Compression (optional)** — with compression enabled, the compression model (or the
    synthesizer as fallback) produces a structured
    Consensus / Disagreements / Evidence / Open-questions summary. Emits a `compressed` event with
    rough token estimates. A failure is logged and the run continues **uncompressed**.
12. **Synthesis** — the synthesizer answers from either the compressed summary or the full
    transcript + opinions.
13. **Failure handling at synthesis** — if synthesis throws, the workflow yields
    `synthesisError` carrying a `partialPayload` (the opinions and failures collected so far) and
    returns. The client keeps the opinions and offers a retry against
    `POST /api/gps/synthesize`, which re-runs synthesis **only**. This is the main "don't repeat
    expensive work" path — do not break it.

### Streaming event contract

`GpsStreamEvent` is serialized one JSON object per line (NDJSON, `application/x-ndjson`) by
`src/app/api/gps/route.ts`, and parsed by `llmgps-shell.tsx`. The event types are:

`progress` · `thinking` · `outputPreview` · `opinion` · `webSearchResults` · `compressed` ·
`result` · `synthesisError` · `error`

Adding a field to an existing event is usually safe. **Renaming or removing an event type, or
changing its shape, is a breaking change** — update both the producer (`src/lib/gps.ts`) and the
consumer (`src/components/llmgps-shell.tsx`) in the same PR.

---

## Adding or modifying a setting

Settings span seven files. Missing a step gives you the worst failure mode in this codebase: a
field that exists in TypeScript, appears in the UI, saves without an error — and silently vanishes
on restart.

> **The trap:** `encryptSecrets()` and `decryptSecrets()` in `src/lib/server-state.ts` both
> enumerate the fields of `OwnerSecrets` **by hand**. `encryptSecrets` uses `satisfies
> OwnerSecrets`, which catches wrong types and unknown keys — but a field you declared *optional*
> on `OwnerSecrets` and then forgot to list produces **no TypeScript error at all**. It just never
> persists. Add your field to **both** functions.

Checklist:

1. **`src/lib/app-config.ts`** — add the config type, its `default*` constant, and a
   `sanitize*()` function. Add the field to `AppStatusPayload` if the client needs to read it.
2. **`src/lib/server-state.ts` → `OwnerSecrets`** — add the field. Make it optional (`?:`) so
   existing encrypted payloads written before your change still decrypt.
3. **`src/lib/server-state.ts` → `SettingsUpdate`** — add the field as a `Partial<...>`.
4. **`src/lib/server-state.ts` → `encryptSecrets()` AND `decryptSecrets()`** — add the field to
   **both**, wrapped in your `sanitize*()` call. ← *this is the step people miss*
5. **`src/lib/server-state.ts` → the rest** — `OwnerRecord`, `readStore()`, `writeOwner()`,
   `getAppStatus()`, `initializeOwner()`, `saveOwnerSettings()`, and `getExecutionSettings()` if
   the GPS workflow needs the value at execution time.
6. **`src/app/api/settings/route.ts`** — add the field to `SettingsPayload` and pipe it through
   `saveOwnerSettings` with its sanitizer. Never trust the client shape.
7. **`src/components/llmgps-shell.tsx`** — add the `useState`, load it in the app-status effect,
   add a save handler, and add the UI.
8. **`src/lib/locales/en.ts` and `src/lib/locales/zh.ts`** — add any new user-facing strings to
   both.

**How to actually verify persistence** (do not skip this): save the setting in the UI, fully
restart the dev server, reload the page, and confirm the value is still there. A round trip
through `encryptSecrets` → SQLite → `decryptSecrets` is the only real test.

**If the value must reach a model call**, it also needs to flow
`getExecutionSettings()` → `src/app/api/gps/route.ts` → `GpsExecutionPayload` → the point of use
in `src/lib/gps.ts`.

---

## Adding a model or provider integration

Providers are data plus a request shape. `ProviderPreset.requestShape` is one of
`openai-compatible`, `anthropic`, `gemini`, `ollama`, and `sendModelMessage` /
`sendModelMessageWithThinking` dispatch on it.

**If the provider is OpenAI-compatible** (most are), this is a small change:

1. Add the id to the `ProviderId` union in `src/lib/llm.ts`.
2. Add a `ProviderPreset` entry to `PROVIDER_PRESETS` with `requestShape:
   "openai-compatible"`, `authStrategy: "api-key"`, a real `docsUrl`, and an `apiKeyPlaceholder`
   that is obviously synthetic.
3. Add the endpoint to the `switch` in `getOpenAICompatibleBaseUrl()` in `src/lib/gps.ts`.
4. Add the id to the provider allow-list in `sanitizeModelSelection()` in `src/lib/app-config.ts`
   — **and**, while the two lists are still separate, to the one in `sanitizeModelSelection()` in
   `src/lib/chat-history.ts`, or opinions from that provider will be dropped when a conversation is
   saved. (Once [#3](https://github.com/leodenglovescode/llmgps/issues/3) unifies them, one edit
   will do.)
5. Check whether the model needs the `isReasonerModel()` exclusion (models matching `reasoner`,
   `r1` or `qwq` are sent without `temperature`).
6. Confirm the streaming shape. `sendOpenAICompatibleMessageWithThinking` expects SSE `data:`
   lines with `choices[].delta.content`, and reads reasoning from `delta.reasoning_content`.
   If the provider streams something else, normalize it there.

**If it needs a new request shape**, additionally:

- Add the shape to the `ProviderPreset["requestShape"]` union.
- Implement both a buffered `send<X>Message` and a streaming
  `send<X>MessageWithThinking` returning `ThinkingResult` (`{ content, thinking }`), and add both
  to the dispatch switches.
- Route all HTTP through `proxyFetch(url, options, proxyUrl)` so proxy support keeps working.
- Set a timeout. Existing calls use `AbortSignal.timeout(PROVIDER_REQUEST_TIMEOUT_MS)` (120s);
  Ollama instead uses a 30s **idle** timer that resets on every chunk.
- Wrap failures in `normalizeProviderError()` / `GpsError` so the workflow can record them as
  per-model failures instead of aborting the run.

**If the provider is not reached over HTTP from llmgps** — for example the subscription CLIs —
route it through `agent-service/` instead of adding a subprocess to `src/lib/gps.ts`. llmgps
should keep making HTTP calls and nothing else; the isolation only holds if the risky work stays
in its own container. See `agent-service/README.md`.

**In all cases:**

- **Credentials stay on the server.** Keys are read from the encrypted store in
  `getExecutionSettings()` and injected by the route handler. They must never appear in
  `AppStatusPayload` or any client payload.
- **UI exposure**: the Settings provider list renders from `PROVIDER_PRESETS`, so a new preset
  shows up automatically. Selectable models still come from user-entered model IDs.
- **Localization**: any new user-facing string goes in both `en.ts` and `zh.ts`.
- **Verification**: say in your PR how you tested it — which model IDs, which modes (Single, GPS,
  Debate), whether streaming and thinking traces rendered, and whether a deliberate failure (bad
  key) surfaced as a per-model failure rather than killing the run.

### Model selection

`availableModels` in the shell comes **exclusively** from user-defined `customModels`. The
`models` arrays inside `PROVIDER_PRESETS` are not offered as selectable presets; presets exist for
credential metadata and request-shape classification. Don't "fix" this by injecting presets
without discussing it first — it is deliberate, so new model releases don't require a llmgps
release.

`toggleResponderModel` enforces **one responder per provider** (selecting a second model from the
same provider replaces the first) and a maximum of 5. The synthesizer has no per-provider
restriction.

---

## Localization

- `src/lib/locales/en.ts` is the source of truth. The `Locale` type is derived from it
  (`typeof en`).
- `src/lib/locales/zh.ts` is typed `Locale`, so **TypeScript enforces key parity**. A missing key
  is a build error; run `npx tsc --noEmit` after touching either file.
- Some values are functions (e.g. `ownerDetected: (u: string) => ...`). Keep the signature
  identical in both files.
- If you cannot write the Chinese string, say so in the PR — a maintainer would rather fill in one
  translation than review an English string hard-coded into a component.
- Not all strings are localized yet; several progress messages in `src/lib/gps.ts` are English-only.
  Moving them into the locale system is a good contribution.

---

## Privacy & security

- **Never commit API keys, tokens, cookies or `.llmgps-data.*` files.** They are git-ignored;
  keep it that way. Use obviously synthetic values in examples and tests (`sk-test-xxx`,
  `http://127.0.0.1:11434`).
- **Never log decrypted secrets.** `logError`/`logWarn`/`logInfo` write to a file on disk. Provider
  errors are logged — make sure a new code path can't put a key into an error message. Note that
  proxy credentials are embedded in the proxy URL, so never log `proxyUrl`.
- **Preserve the server/client boundary.** `server-state.ts`, `session.ts`, `server-auth.ts` and
  `logger.ts` are `import "server-only"`. Anything shared with the client belongs in
  `app-config.ts`, `llm.ts` or `chat-history.ts`.
- **Watch what `getAppStatus()` returns.** It deliberately returns `configuredProviders` (a list of
  which providers have keys) rather than the keys themselves. It *does* currently return
  `webSearchConfig.apiKey` and `customEndpointConfig.baseUrl` to the authenticated owner, because
  the settings UI edits them. Don't widen this to provider API keys.
- **Be careful with `OwnerSecrets`.** Every field is inside one AES-256-GCM envelope. Reordering
  is harmless; renaming a field silently drops the old value on the next read, because the
  sanitizers substitute defaults for anything they don't recognize. If a rename is genuinely
  needed, write a migration path that reads the old key first.
- **Do not weaken the local encryption casually.** AES-256-GCM + scrypt, envelope version 1, key
  from `LLMGPS_DATA_KEY` / `LLMGPS_DATA_KEY_FILE` / a generated `0600` key file in local dev.
  Changing the KDF, cipher or envelope format needs a migration and an explicit discussion.
- **Be honest about the threat model.** This encryption protects data at rest against someone who
  reads the database file without the key. It does not protect a compromised host, a compromised
  browser session, or an instance exposed to the internet. Don't document it as more than that.

---

## Cost awareness

llmgps fans out to multiple paid APIs, so a careless change can multiply someone's bill.

- **Do not add tests or scripts that call live paid APIs by default.** If a test needs a real
  provider, gate it behind an explicit environment variable and skip it when unset.
- **Count the calls your change adds.** A Debate run with 5 responders already costs up to 5
  initial + 10 debate + 2 consensus + 1 optional compression + 1 synthesis calls, plus one
  memory-relevance check and up to 1 query-generation call. Adding "one small check" to the loop
  can mean five more calls per round.
- **Don't duplicate calls.** Reuse a result you already have rather than re-asking a model.
- **Preserve the cheap-retry paths.** `runSynthesisOnly` exists so a synthesis failure doesn't
  force a full re-run. Rolling context and compression exist to keep prompts small. Changes that
  quietly bypass these are cost regressions even if the output looks the same.
- **Prefer cheap models for meta-tasks.** Consensus checks, memory relevance and query generation
  are classification-ish jobs; the design already lets users point them at small models.
- **Say so in your PR** if a change alters how many model calls a run makes.

---

## Pull request expectations

- **Keep PRs focused.** One feature or one fix. Do not bundle a large refactor with a behaviour
  change — reviewers cannot tell which diff caused which effect.
- **Explain the why**, not just the what. What problem were you hitting?
- **Describe behaviour changes explicitly**, especially anything touching the debate loop, the
  streaming event contract, or persisted settings.
- **Include screenshots or a short clip for UI changes.** The UI is the product here.
- **List what you ran.** At minimum `npm run lint` and `npx tsc --noEmit`; ideally `npm run build`
  and a manual run of the affected mode.
- **Call out provider/API cost implications** if your change adds, removes or reorders model calls.
- **Checklist before opening:**
  - [ ] No API keys, tokens, hostnames or personal data in the diff (`git diff` it yourself).
  - [ ] `npm run lint` and `npx tsc --noEmit` pass.
  - [ ] New settings added to **both** `encryptSecrets` and `decryptSecrets`, and verified across a
        server restart.
  - [ ] New user-facing strings added to both `en.ts` and `zh.ts`.
  - [ ] Streaming event contract unchanged, or producer and consumer updated together.
  - [ ] Docs updated if you changed behaviour they describe.

---

## Potential contribution areas

The project has no formal roadmap. Specific work is tracked in
**[GitHub issues](https://github.com/leodenglovescode/llmgps/issues)** — that is the source of
truth for *what needs doing*, while this document is the source of truth for *how to do it*. If an
issue interests you, comment on it before starting so nobody duplicates effort.

### Currently open

Descriptions, current status and relevant files live in the issues themselves.

| Issue | Area | Difficulty |
| --- | --- | --- |
| [#2 Debate runs are dropped from saved conversation history](https://github.com/leodenglovescode/llmgps/issues/2) | Persistence | Good first issue |
| [#3 Provider allow-lists have drifted](https://github.com/leodenglovescode/llmgps/issues/3) | Persistence | Good first issue |
| [#4 Run web-search queries in parallel](https://github.com/leodenglovescode/llmgps/issues/4) | Retrieval | Good first issue |
| [#5 Handle debate rounds where most responders fail](https://github.com/leodenglovescode/llmgps/issues/5) | Orchestration | Medium |
| [#6 Blind model identities during consensus and debate](https://github.com/leodenglovescode/llmgps/issues/6) | Orchestration | Medium |
| [#7 Structured claim-level consensus](https://github.com/leodenglovescode/llmgps/issues/7) | Orchestration | Hard — design discussion first |
| [#8 Token and cost accounting per run](https://github.com/leodenglovescode/llmgps/issues/8) | Cost | Medium |
| [#9 Evaluation harness for Single vs GPS vs Debate](https://github.com/leodenglovescode/llmgps/issues/9) | Evaluation | Hard |

### Untracked gaps

Real gaps with no issue filed yet. Open one (using the contributor task template) if you want to
take any of these on.

- **No test framework at all.** Picking one (Vitest fits Next.js well) and covering the pure
  functions first — `sanitize*` in `app-config.ts`, `buildOpinionMessages`,
  `injectMemoriesIntoMessages`, `buildSearchContextBlock`, the encrypt/decrypt round trip — would
  be high-value and needs no network access.
- **Hard-coded English progress strings.** Progress messages in `src/lib/gps.ts` bypass the locale
  system entirely, so the Chinese UI shows English mid-run.
- **`.env.example` is incomplete.** `LLMGPS_LOG_DIR`, `NEXT_DEV_ALLOWED_ORIGINS` and
  `LLMGPS_CONTAINERIZED` are read by the code but not documented there.
- **Provider health / status UX.** There is no way to check whether a configured key actually
  works short of running a query.
- **Cost-aware routing.** Automatically using cheap models for consensus, query generation and
  memory-relevance checks. Depends on #8.
- **Prompt caching.** Fan-out sends a near-identical prompt to every responder and debate rounds
  resend the whole context; providers that support caching are not being asked to.
- **No search result ranking or budget.** Results are concatenated in arrival order after URL
  dedup, with no relevance ordering and no cap on total evidence size.
- **Only two search providers.** Brave and Tavily are hard-coded as branches inside
  `fetchWebSearchResults`; the shape is close to being a small adapter interface.
- **`llmgps-shell.tsx` is ~3.5k lines** and holds every piece of client state. Extracting settings,
  history and the chat surface into separate components would make the UI contributable. Do this
  incrementally, one region per PR.

---

## Coding-agent instructions

When operating as a coding agent in this repository:

1. Read [AGENTS.md](AGENTS.md), this file, and `CLAUDE.md` if it is present in the checkout.
2. Inspect the affected code before proposing changes. Do not work from a summary of
   `src/lib/gps.ts` — open it.
3. Do not assume `CLAUDE.md` or these docs are current. When the implementation disagrees, the
   implementation wins; fixing the stale doc is in scope, silently documenting the stale behaviour
   is not.
4. Make the smallest coherent change that solves the task. No opportunistic refactors, no
   reformatting of files you didn't otherwise need to touch.
5. Preserve existing contracts unless the task explicitly changes them: the `GpsStreamEvent` NDJSON
   shape, the `/api/*` request and response shapes, and the `OwnerSecrets` field names.
6. Do not add dependencies silently. If one is genuinely required, say so explicitly and justify
   it; documentation and config changes never need one.
7. Do not make live calls to paid provider APIs unless the user explicitly asks. Verifying a
   provider integration by spending someone's credits is not an acceptable default.
8. Run the real local checks: `npm run lint` and `npx tsc --noEmit`. There is no `npm test`.
9. Report back concretely: files changed, what each change does, which checks you ran and their
   actual output, and anything you deliberately left alone.
10. Run `git status` first and leave unrelated uncommitted work untouched.
