const knowledge = [
  {
    topic: "discord-intents",
    terms: ["discord", "intents", "message content", "guild members", "presence"],
    answer: "Discord Gateway Intents control which event data a bot receives. Guilds is needed for many server events, GuildMembers for member join/member data, GuildPresences for presence data, and MessageContent for reading ordinary message text. Privileged intents must also be enabled in the Discord Developer Portal, and verified apps may need approval."
  },
  {
    topic: "discord-permissions",
    terms: ["permission", "permissions", "role", "moderation", "ban", "kick", "timeout"],
    answer: "Discord permissions are checked by the API when an action runs. A moderation command should check the caller's configured moderator role and permissions, check the bot's permission and role hierarchy, validate the target, then log the result. Never rely only on hiding a command."
  },
  {
    topic: "discord-js",
    terms: ["discord.js", "discord js", "node", "bot", "client", "interaction", "slash command", "prefix command"],
    answer: "In discord.js v14, create a Client with the required GatewayIntentBits, register event listeners such as interactionCreate and messageCreate, and keep command execution separate from event handling. Slash commands use interactions; prefix commands are parsed from messageCreate and require MessageContent intent to read message text."
  },
  {
    topic: "uranium",
    terms: ["uranium", "uranium bot", "uranium ai", "project"],
    answer: "Uranium is your Discord moderation and community bot with a separate web dashboard. Uranium AI is being built as a separate Node.js service so the production bot, dashboard, and Lavalink can remain isolated."
  },
  {
    topic: "node",
    terms: ["node", "nodejs", "javascript", "express", "api", "server"],
    answer: "Node.js runs JavaScript outside the browser. For an Express API, define routes, validate input, authenticate private endpoints, handle errors centrally, and keep secrets in environment variables rather than source files."
  },
  {
    topic: "render",
    terms: ["render", "deploy", "hosting", "service", "health", "free plan"],
    answer: "Render hosts the separate Uranium AI Node.js service. Its health endpoint is /health. Free web services can sleep after inactivity, so the first request after a sleep may take longer. A successful deploy confirms build and startup, not that every AI capability is connected."
  },
  {
    topic: "security",
    terms: ["security", "token", "secret", "api key", "credential", "password"],
    answer: "Keep bot tokens and API keys private. Store them as environment variables or a secret manager, never commit them to GitHub, and use the narrowest permissions needed. If a token is exposed, rotate it immediately."
  }
];

const stopWords = new Set(["the","a","an","is","are","was","were","to","for","of","and","or","in","on","with","how","what","why","can","you","i","my","me","please","bhai","bro","tell","explain","about"]);

function tokens(value) {
  return String(value || "").toLowerCase()
    .replace(/[^a-z0-9+#\s-]/g, " ")
    .split(/\s+/)
    .filter((word) => word.length > 1 && !stopWords.has(word));
}

function scoreDocument(queryTokens, document) {
  const terms = new Set([...tokens(document.topic), ...document.terms.flatMap(tokens)]);
  let score = 0;
  for (const token of queryTokens) {
    if (terms.has(token)) score += 1 + (document.terms.some((term) => tokens(term).includes(token)) ? 1 : 0);
  }
  return score;
}

export function answerLocally(input, history = []) {
  const text = String(input || "").trim();
  const normalized = text.toLowerCase();
  if (!text) return { answer: "Send me a question and I'll try to help.", source: "local" };

  if (/^(hi|hello|hey|hii|good morning|good evening)[!.\s]*$/i.test(text)) {
    return { answer: "Hello! I'm Uranium Brain, running locally inside the Uranium AI service. Ask me about Discord, discord.js, Node.js, security, or the Uranium project.", source: "local" };
  }
  if (/\b(who are you|what are you|your name)\b/.test(normalized)) {
    return { answer: "I'm Uranium Brain, the locally implemented assistant engine for the Uranium project. This first version uses original intent matching and a small built-in knowledge base, not an external AI model.", source: "local" };
  }

  const queryTokens = tokens(text);
  let best = null;
  let bestScore = 0;
  for (const document of knowledge) {
    const score = scoreDocument(queryTokens, document);
    if (score > bestScore) {
      best = document;
      bestScore = score;
    }
  }

  if (best && bestScore >= 2) {
    return { answer: best.answer, source: "uranium-local-knowledge", topic: best.topic, confidence: Math.min(0.95, bestScore / Math.max(4, queryTokens.length)) };
  }

  const recentContext = history.slice(-4).filter((item) => item && typeof item.content === "string");
  if (recentContext.length) {
    return { answer: "I don't have enough trained knowledge to answer that accurately yet. I can currently answer questions about Discord, discord.js, Node.js, Render, security, and Uranium. This conversation context is retained, but I won't invent an answer.", source: "local-fallback", needsTraining: true };
  }
  return { answer: "I don't know that yet. My first local knowledge pack covers Discord, discord.js, Node.js, Render, security, and Uranium. The next step is to expand and train Uranium Brain on verified knowledge instead of guessing.", source: "local-fallback", needsTraining: true };
}

export const brainInfo = {
  name: "Uranium Brain",
  version: "0.1.0",
  engine: "local-intent-retrieval",
  externalModelRequired: false,
  topics: knowledge.map((item) => item.topic)
};
