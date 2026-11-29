# Uranium AI

A separate Node.js service for the Uranium project. It does not replace or modify the production bot, dashboard, or Lavalink service.

## Uranium Brain 0.1

This first local version is original code written for this project. It does not call Gemini, OpenAI, Groq, or another hosted model. It currently uses intent matching and a small hand-authored knowledge base for Discord, discord.js, Node.js, Render, security, and Uranium.

**Important limitation:** this is an early local knowledge engine, not yet a trained neural language model or a ChatGPT-level general assistant. Unknown questions are explicitly reported as unknown rather than answered with fabricated facts. Building a capable model from scratch requires a substantial original training corpus, training compute, evaluation, and iterative model work. Render's free web-service tier is for serving this lightweight API, not training a large model.

## Configuration

Set `AGENT_API_KEY` in the Render service environment. It protects the private chat endpoint. No model-provider credentials are required by this local engine.

Never commit secrets or paste them into chat.

## Endpoints

- `GET /health`: health check.
- `GET /v1/status`: reports local engine and connected capabilities.
- `POST /v1/chat`: authenticated local chat endpoint. Body: `{"messages":[{"role":"user","content":"How do Discord.js slash commands work?"}]}`.

## Current capability status

- Local knowledge chat: implemented for a small set of topics.
- Conversation context: accepted by the API, but long-term persistent memory is not implemented.
- Discord data, GitHub, Render management, web research, Firebase, and moderation tools: not connected yet. Each requires its own scoped integration and permission checks.
- Training pipeline and neural language model: not implemented yet.
