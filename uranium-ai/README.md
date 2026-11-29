# Uranium AI

A separate Node.js service for the Uranium project. It does not replace or modify the production bot, dashboard, or Lavalink service.

## Uranium Brain 0.2

This version is original project code and does not call Gemini, OpenAI, Groq, or another hosted model. It uses a local ranked-retrieval engine over a curated knowledge corpus of 45 topic documents.

Coverage includes Discord gateway intents, permissions, role hierarchy, slash and prefix commands, interactions, audit logs, rate limits, embeds, components, webhooks, tokens, caching, sharding, backups, moderation, automod, anti-nuke design, Node.js, JavaScript, Express, API authentication and validation, SQL, Supabase, Git, testing, Render, hosting, environment variables, web security, AI fundamentals, RAG, evaluation, privacy, monitoring, performance, and Uranium.

The retrieval engine ranks candidate documents from query overlap and coverage. It returns the selected topic and a confidence estimate, and marks unsupported questions as knowledge gaps instead of inventing answers.

**Important limitation:** this is a local retrieval assistant, not yet a trained neural language model or a ChatGPT-level general assistant. A retrieval corpus improves factual coverage but does not train model weights. A from-scratch model still needs a tokenizer, architecture, substantial original training data, compute, evaluation, and iterative training. Render's free web-service tier is for serving this lightweight API, not training a capable language model.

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
- Confidence and knowledge-gap metadata: returned by the chat API.
- Conversation context: accepted, but persistent long-term memory is not implemented.
- Discord live data, GitHub actions, Render management, web research, Firebase, and moderation execution: not connected yet. Each requires its own scoped integration, audit logging, and permission checks.
- Neural language-model training pipeline: not implemented yet.

## Tests

Run `npm test` from this directory. Tests cover identity, Discord.js, API security, database queries, Render deployment guidance, AI training concepts, unknown-question handling, and corpus size.
