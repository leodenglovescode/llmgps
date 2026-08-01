<!--
Thanks for contributing. Keep PRs focused — one feature or one fix.
See CONTRIBUTING.md for the full expectations.
-->

## What changed?

<!-- A short description of the change. -->

## Why?

<!-- What problem does this solve? Link an issue if there is one. -->

## Behavior changes

<!--
Anything a user or another contributor would notice. Call out explicitly if you touched:
- the debate/consensus loop
- the GpsStreamEvent NDJSON contract
- persisted settings (OwnerSecrets)
- any /api/* request or response shape
Write "none" if this is purely internal.
-->

## Testing / validation

<!-- What you actually ran, and what you observed. -->

- [ ] `npm run lint`
- [ ] `npx tsc --noEmit`
- [ ] `npm run build`
- [ ] Manually exercised the affected path (say which mode: Single / GPS / Debate)

## Screenshots

<!-- Required for UI changes. Before/after is ideal. -->

## Provider / API impact

<!--
Does this change which providers are called, how requests are shaped, or how failures surface?
Which providers and models did you test against? Write "none" if not applicable.
-->

## Cost implications

<!--
Does this add, remove or reorder model calls? llmgps fans out to multiple paid APIs — a Debate
run with 5 responders is already up to ~19 calls. Write "none" if call counts are unchanged.
-->

## Checklist

- [ ] No API keys, tokens, proxy credentials, hostnames or personal data in the diff
- [ ] No `.llmgps-data.*` or `logs/` files committed
- [ ] New settings added to **both** `encryptSecrets` and `decryptSecrets`, and verified to survive a server restart
- [ ] New user-facing strings added to **both** `src/lib/locales/en.ts` and `zh.ts`
- [ ] Streaming event contract unchanged, or producer and consumer updated together
- [ ] No new dependencies, or a justification is given above
- [ ] Documentation updated if this changes behavior it describes
