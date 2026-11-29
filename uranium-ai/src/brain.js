import knowledge from "./knowledge.json" with { type: "json" };

const stopWords = new Set([
  "the","a","an","is","are","was","were","to","for","of","and","or","in","on","with",
  "how","what","why","can","you","i","my","me","please","bhai","bro","tell","explain",
  "about","does","do","it","this","that","your","our","we","they","their","from","at",
  "be","as","by","when","where","which","who","will","would","should","could",
  "ka","ki","ke","ko","se","me","mein","hai","hain","ho","tha","thi","the","aur",
  "bhi","toh","kya","kaise","kyun","kyu","batao","samjhao","plz","pls"
]);

// Query-only aliases help the original retrieval engine understand common
// Hinglish phrasing without changing the source knowledge documents.
const aliases = new Map(Object.entries({
  discordjs: "discord", "discord.js": "discord",
  github: "git", gh: "git", pr: "pull request", prs: "pull request",
  "pull-request": "pull request", repo: "repository", repos: "repository",
  kaise: "how", kese: "how", kya: "what", kyun: "why", kyu: "why",
  batao: "explain", btao: "explain", samjhao: "explain", smjhao: "explain",
  banao: "build", banana: "build", banau: "build", bnana: "build",
  karu: "do", karo: "do", kare: "do", krna: "do", krdo: "do",
  chalu: "start", chalao: "run", chalana: "run", band: "disable",
  dikkat: "problem", dikkat: "issue", problem: "error", dikkat: "error",
  thik: "fix", theek: "fix", sudharo: "fix", sudhar: "fix",
  jaldi: "fast", abhi: "now", server: "server", bot: "bot",
  "ai": "language model", model: "language model"
}));

const supplementalKnowledge = [
  {
    topic: "discord-bot-setup",
    terms: ["create discord bot", "discord developer portal", "bot application", "discord.js client", "gateway intents", "bot token"],
    answer: "To create a Discord bot, make an application in the Discord Developer Portal, add a bot user, protect its token as a secret, choose only the Gateway Intents it needs, and invite it with the minimum permissions required. In discord.js, create a Client with the required intents, register commands, and handle interactions or messages. Never paste the bot token into chat or commit it."
  },
  {
    topic: "github-pull-requests",
    terms: ["github pull request", "git branch merge", "review changes", "merge commit", "pull request checks"],
    answer: "A GitHub pull request proposes changes from a feature branch into a base branch. Review the changed files and diff, run tests, resolve requested changes, and merge only when checks pass. After merging, verify the production host deployed the exact merge commit. A merged PR and a live deployment are separate states."
  },
  {
    topic: "render-troubleshooting",
    terms: ["render logs deploy failed", "render service environment variables", "health check", "runtime logs", "build logs"],
    answer: "For a Render problem, inspect the latest deployment status first, then its build logs and runtime logs. Confirm the service branch, root directory, build command, start command, and required environment variable names. Check the health endpoint after deployment. Never share secret values in logs or screenshots."
  },
  {
    topic: "discord-moderation-permissions",
    terms: ["discord moderation command timeout ban kick warn", "member permissions", "bot role hierarchy", "moderator authorization"],
    answer: "Before a moderation action, verify the caller's moderator permission, the bot's permission, role hierarchy, target member, and the server's configured rules. Use confirmation for high-impact actions, record a reason, and write an audit log. The AI must not claim an action happened unless the bot actually executed it and received success."
  },
  {
    topic: "uranium-ai-status",
    terms: ["uranium ai brain retrieval model training neural network", "uranium local ai", "conversation context"],
    answer: "Uranium Brain is currently an original local retrieval engine over a curated knowledge corpus. It can rank supported topics and identify knowledge gaps, but it is not yet a trained neural language model and cannot freely generate answers like a large language model. Conversation-aware retrieval and Hinglish query normalization improve how it finds relevant knowledge; they do not change model weights."
  }
];

function tokens(value) {
  const raw = String(value || "").toLowerCase()
    .normalize("NFKC")
    .replace(/discord\\.js/g, "discordjs")
    .replace(/node\\.js/g, "nodejs")
    .replace(/[^\\p{L}\\p{N}+#\\s-]/gu, " ")
    .split(/\\s+/)
    .filter((word) => word.length > 1 && !stopWords.has(word));
  const expanded = [];
  for (const word of raw) {
    const alias = aliases.get(word);
    if (alias) expanded.push(...alias.split(/\\s+/));
    else expanded.push(word);
  }
  return expanded;
}

function documentTerms(document) {
  return [...new Set([
    ...tokens(document.topic.replaceAll("-", " ")),
    ...document.terms.flatMap(tokens),
    ...tokens(document.answer)
  ])];
}

const indexedKnowledge = [...knowledge, ...supplementalKnowledge].map((document) => ({
  ...document,
  terms: documentTerms(document),
  phraseText: [document.topic, ...document.terms].join(" ").toLowerCase()
}));

function extractOriginalUserText(value) {
  const text = String(value || "").trim();
  const marker = "[original user text] ";
  const markerIndex = text.lastIndexOf(marker);
  if (markerIndex < 0) return text;
  let original = text.slice(markerIndex + marker.length);
  const endMarker = "\\n[conservative typo/short-form normalization]";
  const endIndex = original.indexOf(endMarker);
  if (endIndex >= 0) original = original.slice(0, endIndex);
  return original.trim();
}

function previousUserText(history) {
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const item = history[index];
    if (item?.role !== "user") continue;
    const content = typeof item.content === "string"
      ? item.content
      : (item.parts || []).map((part) => part?.text || "").join("\\n");
    const extracted = extractOriginalUserText(content);
    if (extracted) return extracted;
  }
  return "";
}

function rankDocument(query, queryTokens, document) {
  const counts = new Map();
  for (const token of document.terms) counts.set(token, (counts.get(token) || 0) + 1);
  let score = 0;
  const matched = new Set();
  for (const token of queryTokens) {
    if (counts.has(token)) {
      score += 1 + Math.min(1, Math.log2(counts.get(token) + 1) * 0.35);
      matched.add(token);
    }
  }
  const uniqueQuery = new Set(queryTokens);
  const coverage = matched.size / Math.max(1, uniqueQuery.size);
  const phrase = document.phraseText.includes(query.toLowerCase().trim()) ? 3 : 0;
  return { score: score + phrase, coverage, matched: matched.size };
}

export function answerLocally(input, history = []) {
  const text = String(input || "").trim();
  if (!text) return { answer: "Send me a question and I'll try to help.", source: "local" };

  const prior = previousUserText(history);
  const isFollowUp = Boolean(prior) && (
    text.length < 55 ||
    /\\b(it|that|this|they|them|there|then|also|and|what about|how about|why|how)\\b/i.test(text) ||
    /\\b(ye|wo|uska|iska|unka|phir|aur|toh|kaise|kyu)\\b/i.test(text)
  );
  const query = isFollowUp ? prior + " " + text : text;
  const normalized = query.toLowerCase();

  if (/^(hi|hello|hey|hii|good morning|good evening)[!.\\s]*$/i.test(text)) {
    return { answer: "Hello! I'm Uranium Brain, running locally inside the Uranium AI service. Ask me about Discord, JavaScript, Node.js, APIs, databases, Git, hosting, security, or the Uranium project.", source: "local" };
  }
  if (/\\b(who are you|what are you|your name)\\b/.test(normalized)) {
    return { answer: "I'm Uranium Brain, the locally implemented assistant engine for the Uranium project. I use an original retrieval engine and a curated local knowledge corpus. I am not yet a trained neural language model.", source: "local" };
  }

  const queryTokens = tokens(query);
  const ranked = indexedKnowledge
    .map((document) => ({ document, rank: rankDocument(query, queryTokens, document) }))
    .sort((a, b) => b.rank.score - a.rank.score);
  const best = ranked[0];
  const enoughEvidence = best && best.rank.matched >= 2 &&
    (best.rank.coverage >= 0.28 || best.rank.score >= 4.5);

  if (enoughEvidence) {
    const answer = isFollowUp
      ? "Continuing from your previous question: " + best.document.answer
      : best.document.answer;
    return {
      answer,
      source: "uranium-curated-knowledge",
      topic: best.document.topic,
      confidence: Number(Math.min(0.96, best.rank.coverage * 0.7 + best.rank.score / 20).toFixed(2)),
      ...(isFollowUp ? { contextUsed: true } : {})
    };
  }

  return {
    answer: "I don't have enough verified knowledge to answer that accurately yet. I won't invent an answer. My current local knowledge pack covers Discord and discord.js, JavaScript and Node.js, APIs, databases, Git, hosting, security, AI basics, and Uranium. This question is a knowledge gap, not something I have learned automatically.",
    source: "local-fallback",
    needsTraining: true,
    ...(isFollowUp ? { contextUsed: true } : {})
  };
}

export const brainInfo = {
  name: "Uranium Brain",
  version: "0.3.0",
  engine: "local-conversation-aware-retrieval",
  externalModelRequired: false,
  neuralModelTrained: false,
  knowledgeDocuments: indexedKnowledge.length,
  topics: indexedKnowledge.map((item) => item.topic),
  features: ["hinglish-query-normalization", "follow-up-context", "knowledge-gap-detection"]
};
