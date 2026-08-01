# llmgps Architecture

A technical orientation to the current implementation. Everything here was checked against the
code; where the code has a rough edge, this document says so rather than describing an idealized
version. If you find a discrepancy, the code is right — please fix this file.

Companion documents: [CONTRIBUTING.md](../CONTRIBUTING.md) (how to contribute),
[AGENTS.md](../AGENTS.md) (short version for coding agents).

---

## 1. High-level system overview

llmgps is a single-user, self-hosted Next.js 16 App Router application. There is exactly one owner
account per deployment. All state — provider keys, settings, chat history — lives in a local
SQLite file; the sensitive part is a single AES-256-GCM-encrypted JSON payload in one row.

The core loop: one question goes to N models simultaneously, they answer independently against
shared evidence, optionally argue, and a synthesizer merges the result.

```mermaid
flowchart TD
    U[User / browser] -->|POST /api/gps| API[GPS route handler]
    API -->|merges server secrets| WF[runGpsWorkflowStreaming]
    WF --> CTX[Context prep<br/>clean · memories · rolling context]
    CTX --> RET[Web retrieval<br/>Brave / Tavily]
    RET --> FAN[Responder fan-out<br/>up to 5 models in parallel]
    FAN --> MODE{debateMode?}
    MODE -->|no| COMP[Optional compression]
    MODE -->|yes| CONS{Consensus?}
    CONS -->|yes| COMP
    CONS -->|no| DEB[Debate round<br/>models critique each other]
    DEB --> R2{rounds < 2?}
    R2 -->|yes, refresh evidence| CONS
    R2 -->|no| COMP
    COMP --> SYN[Synthesis]
    SYN -->|NDJSON stream| U
    SYN -.->|on failure: synthesisError + partial payload| RETRY[POST /api/gps/synthesize]
    RETRY --> U
```

---

## 2. Client / server boundary

**Client** — `src/components/llmgps-shell.tsx` is a `"use client"` component rendered by
`src/app/page.tsx`. It owns essentially all UI state: chat, settings forms, history sidebar, model
selection, and the NDJSON stream reader. It talks to the server only through `/api/*`.

**Server** — Next.js route handlers under `src/app/api/`. Every protected route calls
`getAuthenticatedUsername(request)` from `src/lib/server-auth.ts`, which verifies the HMAC-signed
`llmgps_session` cookie.

**The boundary that matters:** the client never sees provider API keys. It sends a
`ClientGpsRequestPayload` describing *what* to run (models, modes, messages); the route handler
resolves `getExecutionSettings()` from the encrypted store and adds the secrets to produce a
`GpsExecutionPayload`. Modules that must never be imported client-side declare
`import "server-only"`: `server-state.ts`, `session.ts`, `server-auth.ts`, `logger.ts`.

Types shared by both sides live in `src/lib/app-config.ts`, `src/lib/llm.ts` and
`src/lib/chat-history.ts`.

One nuance worth knowing: `getAppStatus()` returns `webSearchConfig` (including its API key) and
`customEndpointConfig` to the *authenticated owner*, because the settings UI edits them. Provider
API keys are deliberately excluded — the client only learns `configuredProviders`, a list of ids.

---

## 3. Important source files

| Path | Responsibility |
| --- | --- |
| `src/lib/gps.ts` | Orchestration. Provider request implementations (buffered + streaming), web retrieval, fan-out, consensus, debate, compression, synthesis, synthesis-only retry. |
| `src/lib/llm.ts` | `ProviderId` union, `PROVIDER_PRESETS`, request-shape classification, shared prompts, `ModelSelection` helpers. |
| `src/lib/server-state.ts` | SQLite schema and access, secret encryption, password hashing, settings persistence, conversation CRUD. |
| `src/lib/app-config.ts` | Config types + `sanitize*` functions + `AppStatusPayload`. The validation layer for anything crossing the network. |
| `src/lib/chat-history.ts` | Conversation record types and their sanitizers. |
| `src/lib/session.ts` | HMAC session tokens (7-day expiry). |
| `src/lib/server-auth.ts` | Cookie → username resolution. |
| `src/lib/logger.ts` | Daily-rotated file logging under `LLMGPS_LOG_DIR`, 1-day retention. |
| `src/lib/locales/{en,zh,index}.ts` | i18n; `en.ts` defines the `Locale` type. |
| `agent-service/server.mjs` | Separate Node service (its own container) that owns the Claude Code and Codex subprocesses for the subscription providers. Not part of the Next.js app and shares no code with it. |
| `src/app/api/gps/route.ts` | Main streaming endpoint. |
| `src/app/api/gps/synthesize/route.ts` | Synthesis retry endpoint. |
| `src/app/api/settings/route.ts` | Settings read/write. |
| `src/app/api/app/status/route.ts` | Boot-time status probe. |
| `src/app/api/conversations/**` | History list/read/write/delete. |
| `src/app/api/auth/**` | `setup`, `login`, `logout`, `onboarding`. |
| `src/app/api/ollama/tags/route.ts` | Local model discovery proxy. |
| `src/app/api/agent-service/health/route.ts` | Proxies the agent service's `/health` probe so Settings can test the connection without the shared secret reaching the client. |
| `src/components/llmgps-shell.tsx` | The entire client application. |
| `src/types/node-sqlite.d.ts` | Minimal ambient declaration for the built-in `node:sqlite` module. |

---

## 4. GPS workflow

`runGpsWorkflowStreaming(payload: GpsExecutionPayload)` in `src/lib/gps.ts` is an async generator
yielding `GpsStreamEvent`s. It is the path the app actually uses.

1. **`ensureValidRequest`** — ≥1 message, 1–5 responders, synthesizer required when `gpsMode`.
2. **`proxyFor(model)`** — closure returning `undefined` for Ollama when `ollamaBypassProxy` is
   set, else `payload.proxyUrl`.
3. **`cleanMessages`** — keep only non-empty `user`/`assistant` messages, trim content.
4. **Memory relevance** (if memories present and a synthesizer is set) — one extra synthesizer call
   asking `YES`/`NO`. Fails **open**: an error means inject anyway.
5. **Rolling context** (if enabled and a previous summary exists) — the conversation is *replaced*
   by `[Context from previous research rounds] → acknowledgement → new question`.
6. **Memory injection** — relevant memories are prepended inside the last user message under
   `[Personal context — keep in mind throughout]`.
7. **Web retrieval** — see §6.
8. **Single-mode short-circuit** — if neither `gpsMode` nor `debateMode`, the first responder
   answers and a `single` result is yielded. No synthesis, no opinion suffix logic beyond the
   normal message.
9. **Fan-out** — `buildOpinionMessages` appends `GPS_OPINION_SUFFIX` to the last user message, then
   every responder runs concurrently via `sendModelMessageWithThinking`. A `createFanOutQueue`
   funnels their interleaved deltas into a single ordered stream the generator can yield from.
   Successful runs append to `initialOpinions`; failures append to `failures[]`. Zero surviving
   opinions throws `GpsError(502)`.
10. **Debate loop** — see §5 (skipped entirely unless `debateMode` and >1 opinion).
11. **Compression** (optional) — see §12.
12. **Synthesis** — the synthesizer is called with either the compressed summary or
    `buildSynthesisMessage(contextMessages, finalOpinions)`, and the final `result` event is
    yielded.

`runGpsWorkflow` (non-streaming) also exists and is exported, but currently has **no caller in the
app**. It implements single and GPS modes only — no debate, no compression, no rolling context.
Treat the streaming generator as the real workflow; if you change behaviour, decide consciously
whether the non-streaming twin should follow.

### Responder fan-out concurrency

```mermaid
sequenceDiagram
    participant WF as runGpsWorkflowStreaming
    participant Q as createFanOutQueue
    participant M1 as Model A
    participant M2 as Model B
    WF->>M1: start (async, not awaited)
    WF->>M2: start (async, not awaited)
    M1-->>Q: thinking / content deltas
    M2-->>Q: thinking / content deltas
    WF->>Q: await next()
    Q-->>WF: interleaved events
    M1-->>Q: done(index, content)
    M2-->>Q: error(index, message)
    Q-->>WF: end (when pending === 0)
```

`createFanOutQueue` is a small push/pull queue: producers `push`, the generator `await next()`.
When the last in-flight request settles it pushes an `end` marker that terminates the drain loop.

---

## 5. Debate workflow

Runs only when `payload.debateMode` is true **and** more than one initial opinion survived.
`MAX_DEBATE_ROUNDS = 2`.

```mermaid
flowchart TD
    S[initialOpinions] --> C{checkConsensus<br/>synthesizer returns YES/NO}
    C -->|YES| DONE[break → synthesis]
    C -->|error| NO[treated as NO]
    C -->|NO| RD{round == 2 and search enabled?}
    NO --> RD
    RD -->|yes| RS[re-run web retrieval<br/>failure is non-fatal]
    RD -->|no| FAN
    RS --> FAN[fan-out: each model sees<br/>the others' current answers]
    FAN --> UPD[surviving answers replace<br/>currentOpinions]
    UPD --> MAX{round == 2?}
    MAX -->|no| C
    MAX -->|yes| DONE
```

Details that matter:

- **Consensus check** (`checkConsensus`) concatenates all opinions labelled by model name and asks
  the synthesizer for exactly `YES` or `NO`, matched with `.toUpperCase().startsWith("YES")`. A
  thrown error is caught and treated as *no consensus* — conservative, but it costs a full debate
  round.
- Because model labels are included, the judge knows which answer came from which brand. Blinding
  them is an open contribution idea.
- **Debate prompt**: each model receives the current enriched conversation, its own previous answer
  as an assistant turn, then a user turn containing the other models' answers and an instruction to
  address disagreements point-by-point.
- **Round failures** are logged via `logError("debate", ...)` and appended to `failures[]` with a
  `Failed in debate round N:` prefix. The round continues with whoever survived — including the
  degenerate case where only one model remains and effectively "debates" itself.
- **Evidence refresh** happens before round 2 only, and only if `webSearchConfig.enabled` and a key
  is present. It re-runs retrieval from the *original* `contextMessages`, not from the debate
  transcript.

---

## 6. Web retrieval flow

`maybeInjectWebSearch(messages, config, proxyUrl, searchQueryModel, apiKeys, ollamaBaseUrl, customEndpointBaseUrl)`.

1. Return unchanged if search is disabled or has no API key, or if there is no user message.
2. **Query generation** — if a `searchQueryModel` is configured, it is prompted with
   `SEARCH_QUERY_GENERATION_PROMPT` and the first 800 characters of the user message, and must
   return a JSON array. Up to 5 queries are taken. Any failure falls back to the raw user message
   truncated to 200 characters.
3. **Search** — each query is sent to Brave (`GET api.search.brave.com/res/v1/web/search`) or
   Tavily (`POST api.tavily.com/search`) through `proxyFetch`, with a 15s timeout. Queries run
   **sequentially** in a `for` loop; a failing query is skipped.
4. **Dedup** — results are collected in arrival order, deduplicated by URL, and snippets without
   text are dropped. There is no relevance re-ranking and no total size cap.
5. **Injection** — `buildSearchContextBlock` renders `[Web Search Results — YYYY-MM-DD]` followed
   by numbered `title (url): snippet` lines. That block is prepended to the conversation as a user
   message plus a canned assistant acknowledgement.
6. Emits a `webSearchResults` event so the UI can show sources.

Every responder receives the identical evidence block — that shared grounding is the point of the
design. Retrieval is best-effort throughout: any thrown error returns the original messages with
`searched: false`.

---

## 7. Streaming / event flow

`src/app/api/gps/route.ts` wraps the generator in a `ReadableStream` and writes
`JSON.stringify(event) + "\n"` per event, with `Content-Type: application/x-ndjson`. The client
reads it with `response.body.getReader()` and splits on newlines.

| Event | Payload | Client effect |
| --- | --- | --- |
| `progress` | `message` | Status line under the composer |
| `thinking` | `model`, `content` (delta) | Appends to that model's live reasoning trace |
| `outputPreview` | `model`, `content` (delta) | Appends to that model's live answer preview |
| `opinion` | `model`, `content`, `phase: 'initial' \| 'debate'` | Final opinion bubble for that model/round |
| `webSearchResults` | `results[]` | Sources panel |
| `compressed` | `compressedContext`, `originalEstimate`, `compressedEstimate` | Stores rolling context, records a compression round |
| `result` | `payload: GpsResponsePayload` | Final synthesized answer |
| `synthesisError` | `error`, `partialPayload` | Keeps opinions, opens the synthesis-retry affordance |
| `error` | `error` | Run failed |

`thinking` and `outputPreview` are **deltas**; `opinion` and `result` are complete. Deltas from
different models interleave, which is why every delta event carries a model label.

Streaming granularity differs by provider: OpenAI-compatible (SSE), Anthropic (SSE), Ollama
(NDJSON) and Claude Code (via the agent service) stream incrementally; **Gemini and Codex are
buffered** — Codex emits item-level rather than token-level events, so its text arrives in
chunks; and Gemini — `sendGeminiMessageWithThinking` calls the
non-streaming `generateContent` endpoint and emits the whole thinking/content in one delta at the
end. That is a known asymmetry, not a bug in the caller.

Aborting: the client holds an `AbortController` for the fetch, so stopping a run cancels the HTTP
request; in-flight provider requests are not individually cancelled.

---

## 8. Settings and encrypted secrets persistence

**Storage** (`resolveStoragePaths`): `LLMGPS_DATA_FILE` if set, otherwise
`/data/.llmgps-data.sqlite` when `LLMGPS_CONTAINERIZED === "true"`, otherwise
`./.llmgps-data.sqlite`. The key file sits beside it as `<name>.key`. (The Docker image sets
`LLMGPS_DATA_FILE=/data/llmgps-data.sqlite` explicitly.) A legacy `.llmgps-data.json` store is
migrated into SQLite on first open.

**Schema** (`initializeDatabase`): WAL mode, `secure_delete = ON`, `user_version = 1`, and two
tables — `owner` (single row, `CHECK (id = 1)`) and `conversations`. The database file is chmod
`0600`.

**Encryption**: `encryptPayload` derives a 32-byte key with `scryptSync(secret, salt)` and encrypts
with `aes-256-gcm`. The stored envelope is JSON: `{ ciphertext, iv, salt, tag, version: 1 }`, all
base64. `decryptPayload` tries the primary secret and, in local dev only, a legacy key at
`~/.llmgps/llmgps-data.key` — re-persisting the working key if the legacy one succeeded.

**Key resolution** (`loadEncryptionSecret`), in order: `LLMGPS_DATA_KEY` → `LLMGPS_DATA_KEY_FILE` →
an existing key file → a newly generated 32-byte hex key written with mode `0600`. **Containerized
runs skip the last two and throw** if no key is supplied, so a Docker deployment can never silently
persist its own key next to the database.

**The hazard.** `OwnerSecrets` is serialized field-by-field:

```mermaid
flowchart LR
    UI[Settings UI] --> R[POST /api/settings]
    R --> SAN[sanitize* from app-config.ts]
    SAN --> SOS[saveOwnerSettings]
    SOS --> WO[writeOwner]
    WO --> ENC["encryptSecrets<br/>(manual field list)"]
    ENC --> DB[(SQLite owner.secrets)]
    DB --> DEC["decryptSecrets<br/>(manual field list)"]
    DEC --> RS[readStore]
    RS --> GAS[getAppStatus] --> UI
    RS --> GES[getExecutionSettings] --> GPS[GPS workflow]
```

`encryptSecrets` and `decryptSecrets` each list every field by hand. `encryptSecrets` uses
`satisfies OwnerSecrets`, which catches unknown keys and wrong types — but a field declared
*optional* on `OwnerSecrets` and omitted from either function compiles cleanly and simply never
persists. Both functions must be edited together. The full 8-step checklist is in
[CONTRIBUTING.md](../CONTRIBUTING.md#adding-or-modifying-a-setting).

A related consequence: the `sanitize*` functions substitute defaults for anything unrecognized, so
**renaming a field silently discards the stored value** on the next read.

**Auth**: `scryptSync`-hashed owner password with a per-account salt and `timingSafeEqual`
comparison. The session cookie is `payload.HMAC-SHA256(payload, sessionSecret)` where
`sessionSecret` itself lives inside the encrypted blob.

---

## 9. Local and self-hosted model paths

### Ollama

- Enabled per-deployment via `OllamaConfig { enabled, baseUrl, bypassProxy }`. When enabled,
  `"ollama"` is appended to `configuredProviders`, which is what makes it selectable.
- `getExecutionSettings()` returns `ollamaBaseUrl` only when Ollama is enabled, falling back to
  `http://127.0.0.1:11434`.
- **No API key.** `getRequiredProviderSecret` returns `null` for Ollama instead of throwing.
- **Proxy bypass.** `proxyFor(model)` returns `undefined` for Ollama models when `bypassProxy` is
  set — a local model should not be routed through an external proxy. This closure exists in
  `runGpsWorkflow`, `runGpsWorkflowStreaming` and (inlined) in `runSynthesisOnly`.
- **Timeouts differ.** Ollama uses a 30s *idle* timer (`OLLAMA_IDLE_MS`) reset on every chunk,
  because a cold local model can take a long time before the first token. Everything else uses a
  120s total timeout.
- **Model discovery**: `GET /api/ollama/tags` proxies `{baseUrl}/api/tags` with an 8s timeout so
  the settings UI can list installed models. Note this route uses plain `fetch`, not `proxyFetch`.
- Streaming is NDJSON from `{baseUrl}/api/chat`, with `message.thinking` mapped to thinking deltas
  and `message.content` to content deltas.

### Subscription CLIs (`claude-code`, `codex`)

- Request shape `agent-service`. **llmgps never spawns a process.** It POSTs to
  `{baseUrl}/run` with a bearer token and reads an NDJSON stream back — structurally the same as
  the Ollama reader. All subprocess handling lives in `agent-service/server.mjs`.
- `getRequiredProviderSecret()` returns `null` for both, like Ollama: the CLIs authenticate from
  their own login inside the agent container, and llmgps stores no key for them.
- They count as configured only when `agentServiceConfig` is enabled *and* has both a base URL and
  a shared secret (`getAgentServiceProviders` in `server-state.ts`).
- The shared secret never reaches the client. `AppStatusPayload` carries `hasSharedSecret: boolean`
  instead, and a blank secret on save means "keep the stored one".
- The agent container is a **security boundary**, not a packaging convenience. It holds
  subscription credentials and deliberately holds no database, no API keys and no
  `LLMGPS_DATA_KEY`. See `agent-service/README.md`.
- **The two providers' tool lockdowns are not equally strong.** Claude Code's `--tools ""` is a
  verified, real "no commands" guarantee. Codex has no equivalent — its `sandboxMode: "read-only"`
  blocks writes but was verified to still let commands *run* (`whoami` executed and returned real
  output), and disabling its shell tool alone was bypassed via its web-search tool's `file://` URL
  handling. For Codex, the container is the actual boundary, not the CLI flags. Full detail and the
  canary-test evidence: `agent-service/README.md`.

---

## 10. Error handling and graceful degradation

The design is: keep going with less, rather than failing the run.

| Failure | Behaviour |
| --- | --- |
| Memory relevance check throws | Fails **open** — memories injected anyway |
| Search query generation throws | Falls back to the raw user message as one query |
| A single search query fails | Skipped; other queries still contribute |
| Web search fails entirely | Messages returned unchanged, `searched: false`, no event |
| One responder fails | Recorded in `failures[]`; run continues on survivors |
| **All** responders fail | `GpsError(502)` — the one fatal case |
| Consensus check throws | Treated as "no consensus" (costs a debate round) |
| Debate-round model fails | Logged, appended to `failures[]`, round continues |
| Round-2 search refresh fails | Non-fatal; previous evidence reused |
| Compression fails | Logged, `compressedContextResult = null`, synthesis uses the full transcript |
| Synthesis fails | `synthesisError` event with `partialPayload`; opinions preserved for retry |

Error normalization: `normalizeProviderError` converts thrown values into `GpsError` with a status;
`extractErrorMessage` unwraps Node's `error.cause` so network failures produce something readable
rather than a bare `fetch failed`. `parseError(response)` pulls a message out of a non-OK provider
response body.

Logging goes to `LLMGPS_LOG_DIR` (default `./logs`), one file per day, purged after 1 day. Be
careful adding logs on paths that could contain credentials — proxy URLs embed username and
password.

---

## 11. Synthesis retry path

When synthesis fails, the workflow yields `synthesisError` with a `partialPayload` containing every
opinion and failure gathered so far, then returns cleanly. The client stores that payload and can
call `POST /api/gps/synthesize` with `{ messages, opinions, synthesizerModel, mode }`.

`runSynthesisOnly` re-reads the server's execution settings, rebuilds the synthesis prompt from the
supplied opinions via `buildSynthesisMessage`, and makes exactly **one** model call. No fan-out, no
debate, no retrieval.

This is the project's main protection against paying twice for expensive work — a Debate run with 5
responders can be ~19 model calls, and losing all of them to one synthesizer hiccup would be
unacceptable. Changes to synthesis must keep this path intact.

Note that `runSynthesisOnly` always uses the *uncompressed* `buildSynthesisMessage` path, even if
the original run compressed the debate. Prompt size on retry can therefore be larger than the
original synthesis call.

---

## 12. Memory and rolling-context behaviour

**User memories** (`UserMemoriesConfig` in `src/lib/app-config.ts`): up to 20 entries, each
truncated to 160 words by `sanitizeUserMemoriesConfig`, stored inside the encrypted blob. The
client sends them as a newline-joined `- text` list only when the feature is enabled and the list
is non-empty. Server-side, they are gated by `checkMemoryRelevance` (a `YES`/`NO` synthesizer call
that fails open) and then merged into the last user message by `injectMemoriesIntoMessages`. Upper
bound on injection is roughly 20 × 160 words.

**Compression** (`CompressionConfig`): when enabled, after the debate finishes the compression
model (or the synthesizer, if none is set) turns the transcript and opinions into a structured
**Consensus / Key Disagreements / Supporting Evidence / Open Questions** summary. The `compressed`
event carries `originalEstimate` and `compressedEstimate` from `estimateTokens`, a deliberately
crude `Math.ceil(length * 0.25)` heuristic used for display only.

**Rolling context**: with `compressionConfig.rollingContext` enabled and a compressed summary from
a previous turn, the next request's conversation is *replaced* by summary → acknowledgement → new
question. This trades conversational fidelity for a bounded context window; it is a substitution,
not an append.

**Client-side trimming**: independently of compression, in GPS/Debate mode
`llmgps-shell.tsx` only sends the last user + synthesis exchange plus the new user message (opinion
bubbles are excluded), to stop multiple long multi-model outputs from accumulating.

---

## 13. Where to be careful

1. **`encryptSecrets` / `decryptSecrets`.** The single most dangerous place to make a partial
   edit. See §8.
2. **The `GpsStreamEvent` contract.** Producer and consumer are 1,700 lines apart in different
   files. Change both together.
3. **The debate loop.** Round counting, opinion replacement (`currentOpinions`) and the "which
   messages does round 2 see" question are subtle. `currentEnrichedMessages` is what debate rounds
   use, while `contextMessages` is what refresh and compression use.
4. **Cost.** Any call added inside the fan-out or the debate loop is multiplied by the responder
   count and the round count.
5. **Locale parity.** `zh.ts` is typed as `Locale`, so an omission is a build error — but the error
   message points at the object literal, not the missing key. Add keys to both files together.
6. **Validation logic is duplicated between `app-config.ts` and `chat-history.ts`.** Both define a
   `sanitizeModelSelection`, and `chat-history.ts` separately decides which `mode` values are
   acceptable. Nothing keeps the two files in agreement, so a change in one silently diverges from
   the other — and because sanitizers drop what they don't recognize, divergence loses data rather
   than raising an error. Two live instances of this are tracked as
   [#3](https://github.com/leodenglovescode/llmgps/issues/3) and
   [#2](https://github.com/leodenglovescode/llmgps/issues/2).
7. **`runGpsWorkflow` vs `runGpsWorkflowStreaming`.** Two implementations of overlapping logic.
   Only the streaming one is wired up. Don't fix a bug in one and assume the other followed.
8. **Server-only imports.** Pulling `server-state.ts` into a client path breaks the build in a
   confusing way. Put shared types in `app-config.ts` / `llm.ts` / `chat-history.ts`.
9. **The agent service's tool lockdown — Claude Code and Codex are NOT equally locked down.**
   Claude Code runs with `--tools ""` (primary — an allowlist, so it fails closed as new tools are
   added upstream) plus a redundant `--settings` deny list as a backstop. The deny list alone would
   fail *open*: anything not named stays permitted, and the built-in set includes
   capability-regaining tools like `Agent`, `Skill` and `ToolSearch`. This was verified with canary
   tests to actually block command execution.

   Codex has no equivalent of `--tools ""`. `sandboxMode: "read-only"` restricts writes only —
   verified that `whoami` still executes and returns real output under it — and disabling the shell
   tool alone was verified bypassed via Codex's web-search tool reading a local file over a
   `file://` URL. What ships (shell + web-search off, network off, read-only sandbox) is best
   effort, not a proven guarantee; assume Codex *can* still act, and rely on the container having
   nothing to act on. Don't add a Codex capability (MCP config, a new tool) without re-running the
   canary tests in `agent-service/README.md` — that file also documents that both CLIs confabulate
   tool use in both directions, so a model's own claim of success or failure is not evidence.

   **When verifying, do not trust the model.** It confabulates tool use in both directions — it
   will claim to have created files it did not create, and misreport its own tool list. Use an
   unguessable canary token, run an unrestricted control first to prove the probe detects access,
   and check the filesystem rather than the reply. Procedure in `agent-service/README.md`.
10. **`llmgps-shell.tsx` size.** At ~3.5k lines, edits in it are easy to make and hard to review.
   Keep changes narrow and localized.
