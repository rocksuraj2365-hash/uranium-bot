# Uranium AI

A separate Node.js service for the Uranium project. It does not replace or modify the production bot, dashboard, or Lavalink service.

## Uranium Brain 0.3

This is original project code and does not call Gemini, OpenAI, Groq, or another hosted model. It uses a local ranked-retrieval engine over a curated knowledge corpus plus a small set of project-specific reference entries.

The engine now supports:
- Conversation-aware retrieval for short follow-up questions.
- Query normalization for common Hinglish phrasing and developer shorthand.
- Ranked topic retrieval with confidence metadata.
- Explicit knowledge-gap responses instead of fabricated answers.
- Authenticated API access and bounded request sizes.

Coverage includes Discord gateway intents, permissions, role hierarchy, slash and prefix commands, interactions, audit logs, rate limits, embeds, components, webhooks, tokens, caching, sharding, backups, moderation, automod, anti-nuke design, Node.js, JavaScript, Express, API authentication and validation, SQL, Supabase, Git, testing, Render, hosting, environment variables, web security, AI fundamentals, RAG, evaluation, privacy, monitoring, performance, and Uranium.

**Important limitation:** this remains a retrieval assistant, not a trained neural language model or a ChatGPT-level general assistant. Conversation context and Hinglish normalization improve retrieval; they do not train model weights or create free-form language generation. A from-scratch model still needs a tokenizer, architecture, substantial original training data, compute, evaluation, and iterative training. Render's free web-service tier can serve this lightweight API, but is not suitable for training a capable language model.

## Configuration

Set `AGENT_API_KEY` in the Render service environment. It protects the private chat endpoint. No model-provider credentials are required.

Never commit secrets or paste them into chat.

## Endpoints

- `GET /`: service identity and brain metadata.
- `GET /health`: health check.
- `GET /v1/status`: engine, corpus size, and connected capabilities.
- `POST /v1/chat`: authenticated local chat endpoint. Body: `{"messages":[{"role":"user","content":"How do Discord.js slash commands work?"}]}`.

## Current capability status

- Local ranked knowledge retrieval: implemented for the curated corpus.
- Hinglish query normalization and short follow-up context: implemented.
- Confidence and knowledge-gap metadata: returned by the chat API.
- Conversation context: used for retrieval, but persistent long-term memory is not implemented.
- Discord live data, GitHub actions, Render management, web research, Firebase, and moderation execution: not connected yet. Each requires its own scoped integration, audit logging, and permission checks.
- Neural language-model training pipeline: not implemented yet.

## Tests

Run `npm test` from this directory. Tests cover identity, Discord.js, Hinglish queries, conversation follow-ups, API security, database queries, Render deployment guidance, AI training concepts, and unknown-question handling.
