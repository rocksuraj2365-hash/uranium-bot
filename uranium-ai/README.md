# Uranium AI service

A separate Node.js API for Uranium. It does not replace or modify the existing bot, dashboard, or Lavalink service.

## Render environment variables

Set these on the new `uranium-ai` service:

- `AGENT_API_KEY`: a long random secret for API callers.
- `AI_BASE_URL`: OpenAI-compatible API base URL, without a trailing slash.
- `AI_MODEL`: model identifier supported by that provider.
- `AI_API_KEY`: provider API key.

Never commit secrets or paste them into chat.

## Endpoints

- `GET /health`: health check.
- `GET /v1/status`: reports which capabilities are configured, without exposing secrets.
- `POST /v1/chat`: authenticated chat endpoint. Body: `{"messages":[{"role":"user","content":"Hello"}]}`.

The first deployment is a secure service scaffold. Chat remains unavailable until the model provider and API authentication secrets are configured. Discord data, GitHub, Render, web research, Firebase, and moderation tools are not connected yet; each needs a separate scoped integration and permission checks. Gemini is not used.
