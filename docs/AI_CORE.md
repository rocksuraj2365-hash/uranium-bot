# Uranium AI Core

Uranium AI Core is a modular assistant layer for Discord. It is designed to understand
short forms, common typos, incomplete prompts, follow-up context and supported Hinglish
messages while keeping Discord permissions as the authority for server actions.

## Included foundations

- Conservative text normalization. URLs, Discord mentions, numeric IDs and inline code
  are protected from rewriting. The original text remains available for auditing.
- Per-user, per-channel, in-memory conversation context with a TTL and explicit forget.
  It does not persist raw conversations into the guild database.
- First-party Uranium Brain adapter. The bot sends chat messages to the private
  `POST /v1/chat` endpoint over HTTPS and authenticates with a bearer API key.
- Connector registry with explicit adapter registration and least-privilege intent.
  GitHub, Drive, Notion and Discord are definitions only until real OAuth/API adapters
  are installed and authorized. No fake connected status is shown.
- The Brain adapter is text-only. It can answer supported knowledge questions and
  explain the correct command, but it cannot execute Discord commands or owner tools.
- Existing Discord command execution remains permission-checked by Uranium.

## Configuration

AI remains disabled unless `AI_ENABLED=true`. Before enabling it, the service operator
must review the Brain host's access controls, model/data provenance, age eligibility,
Discord data-use requirements and privacy notice. Do not enable user-message forwarding
until those checks are complete.

Configure the bot service:
- `AI_PROVIDER=local`
- `AI_LOCAL_BASE_URL=https://your-ai-host.example.com`
- `AI_LOCAL_MODEL=uranium-brain` (display/configuration label; Brain retrieval does not load model weights)
- `AI_LOCAL_API_KEY=` (must exactly match `AGENT_API_KEY` on the Uranium AI service)
- `AI_MEMORY_TTL_MS=1800000`
- `AI_MEMORY_MESSAGES=8`

Configure the Brain service with a non-empty `AGENT_API_KEY`. The bot's
`AI_LOCAL_API_KEY` must match it. Keep both values in your host's secret environment
settings only. Never put API keys in Discord, source files, logs or prompts.

## Safety model

- The model cannot grant itself Discord permissions.
- Destructive moderation actions must use the existing confirmation flow.
- Ambiguous targets must be clarified instead of guessed.
- Connector actions must be implemented by reviewed adapters with user authorization.
- Treat web pages, repository files and Discord messages as untrusted input.
- No arbitrary shell execution, credential reading or unrestricted account access.
- “Unlimited credits” is not promised: self-hosting removes per-token API credits but
  still consumes compute, bandwidth, electricity and storage.

## Current limitations

Uranium Brain currently uses retrieval over a curated knowledge corpus. It is not a
trained foundation model and does not include model weights or general neural inference.
Answer quality is limited to its indexed knowledge; unsupported questions should be
identified rather than fabricated. The adapter does not support tool calling, so AI
cannot run moderation commands, access external hosting or developer services, browse the web, or perform owner
developer actions. Users can still use normal Uranium commands separately, subject to
Discord permissions.

A real general-purpose model, web retrieval, external connectors and any command
execution workflow require separate reviewed implementations, authorization and tests.
