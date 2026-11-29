import express from "express";
import { answerLocally, brainInfo } from "./brain.js";

const app = express();
const port = Number(process.env.PORT || 3000);
const apiKey = process.env.AGENT_API_KEY || "";

app.disable("x-powered-by");
app.use(express.json({ limit: "64kb" }));

app.get("/", (_req, res) => res.json({
  name: "Uranium AI",
  status: "online",
  brain: brainInfo,
  message: "Uranium Brain is running locally. No external model provider is used."
}));

app.get("/health", (_req, res) => res.status(200).json({ ok: true, service: "uranium-ai", brain: brainInfo.version }));

app.get("/v1/status", (_req, res) => res.json({
  service: "uranium-ai",
  brain: brainInfo,
  apiAuthenticationConfigured: Boolean(apiKey),
  capabilities: {
    localChat: true,
    conversationContext: true,
    hinglishQueryNormalization: true,
    knowledgeGapDetection: true,
    neuralLanguageModelTrained: false,
    toolCalling: false,
    discordData: false,
    github: false,
    render: false,
    moderation: false,
    webResearch: false
  }
}));

app.post("/v1/chat", (req, res) => {
  if (!apiKey || req.get("authorization") !== `Bearer ${apiKey}`) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  const messages = req.body?.messages;
  if (!Array.isArray(messages) || messages.length < 1 || messages.length > 30) {
    return res.status(400).json({ error: "messages must be an array containing 1 to 30 entries" });
  }
  for (const message of messages) {
    if (!message || !["system", "user", "assistant"].includes(message.role) || typeof message.content !== "string") {
      return res.status(400).json({ error: "Each message needs a supported role and string content" });
    }
    if (message.content.length > 12000) {
      return res.status(400).json({ error: "Message content exceeds 12000 characters" });
    }
  }

  const latestUserMessage = [...messages].reverse().find((message) => message.role === "user");
  if (!latestUserMessage) return res.status(400).json({ error: "At least one user message is required" });

  const history = messages.slice(0, -1).slice(-12);
  // The Discord bot wraps the original prompt with server metadata. Retrieve
  // against the actual user text so metadata cannot skew topic ranking.
  const marker = "[original user text] ";
  const markerIndex = latestUserMessage.content.lastIndexOf(marker);
  let question = latestUserMessage.content.trim();
  if (markerIndex >= 0) {
    question = question.slice(markerIndex + marker.length);
    const endMarker = "\n[conservative typo/short-form normalization]";
    const endIndex = question.indexOf(endMarker);
    if (endIndex >= 0) question = question.slice(0, endIndex);
    question = question.trim();
  }
  const result = answerLocally(question, history);
  return res.json({
    answer: result.answer,
    brain: brainInfo.name,
    version: brainInfo.version,
    source: result.source,
    ...(result.topic ? { topic: result.topic } : {}),
    ...(typeof result.confidence === "number" ? { confidence: result.confidence } : {}),
    ...(result.needsTraining ? { needsTraining: true } : {}),
    ...(result.contextUsed ? { contextUsed: true } : {}),
    ...(result.contextReceived ? { contextReceived: true } : {})
  });
});

app.use((err, _req, res, _next) => {
  if (err instanceof SyntaxError) return res.status(400).json({ error: "Invalid JSON" });
  return res.status(500).json({ error: "Internal server error" });
});

app.listen(port, "0.0.0.0", () => {
  console.log(`Uranium AI / ${brainInfo.name} listening on port ${port}`);
});
