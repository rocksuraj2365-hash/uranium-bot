import express from "express";

const app = express();
const port = Number(process.env.PORT || 3000);
const apiKey = process.env.AGENT_API_KEY || "";
const providerBase = (process.env.AI_BASE_URL || "").replace(/\/$/, "");
const providerModel = process.env.AI_MODEL || "";
const providerKey = process.env.AI_API_KEY || "";

app.disable("x-powered-by");
app.use(express.json({ limit: "64kb" }));

app.get("/", (_req, res) => res.json({
  name: "Uranium AI",
  status: "online",
  message: "AI service scaffold is running. Configure a model provider to enable chat."
}));

app.get("/health", (_req, res) => res.status(200).json({ ok: true, service: "uranium-ai" }));

app.get("/v1/status", (_req, res) => res.json({
  service: "uranium-ai",
  modelConfigured: Boolean(providerBase && providerModel),
  apiAuthenticationConfigured: Boolean(apiKey),
  capabilities: {
    chat: Boolean(providerBase && providerModel && providerKey && apiKey),
    discordData: false,
    github: false,
    render: false,
    moderation: false,
    webResearch: false
  }
}));

app.post("/v1/chat", async (req, res) => {
  if (!apiKey || req.get("authorization") !== `Bearer ${apiKey}`) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  if (!providerBase || !providerModel || !providerKey) {
    return res.status(503).json({
      error: "AI provider is not configured",
      required: ["AI_BASE_URL", "AI_MODEL", "AI_API_KEY"]
    });
  }

  const messages = req.body?.messages;
  if (!Array.isArray(messages) || messages.length < 1 || messages.length > 30) {
    return res.status(400).json({ error: "messages must be an array containing 1 to 30 entries" });
  }
  const safeMessages = messages.map((m) => {
    if (!m || !["system", "user", "assistant"].includes(m.role) || typeof m.content !== "string") {
      throw new Error("Each message needs a supported role and string content");
    }
    return { role: m.role, content: m.content.slice(0, 12000) };
  });

  try {
    const upstream = await fetch(`${providerBase}/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${providerKey}`
      },
      body: JSON.stringify({ model: providerModel, messages: safeMessages, temperature: 0.7 }),
      signal: AbortSignal.timeout(45000)
    });
    const data = await upstream.json().catch(() => ({}));
    if (!upstream.ok) {
      return res.status(502).json({ error: "Model provider request failed", providerStatus: upstream.status });
    }
    const answer = data?.choices?.[0]?.message?.content;
    if (typeof answer !== "string") return res.status(502).json({ error: "Model provider returned an invalid response" });
    return res.json({ answer, model: providerModel });
  } catch (error) {
    return res.status(502).json({ error: "Unable to reach the model provider" });
  }
});

app.use((err, _req, res, _next) => {
  if (err instanceof SyntaxError) return res.status(400).json({ error: "Invalid JSON" });
  if (err.message?.startsWith("Each message")) return res.status(400).json({ error: err.message });
  return res.status(500).json({ error: "Internal server error" });
});

app.listen(port, "0.0.0.0", () => {
  console.log(`Uranium AI listening on port ${port}`);
});
