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
  gh: "github", pr: "pull request", prs: "pull request",
  "pull-request": "pull request", repo: "repository", repos: "repository",
  kaise: "how", kese: "how", kya: "what", kyun: "why", kyu: "why",
  batao: "explain", btao: "explain", samjhao: "explain", smjhao: "explain",
  banao: "create", banana: "create", banau: "create", bnana: "create", build: "create",\n  smjha: "understand", samajh: "understand", samjha: "understand", smajh: "understand", smjh: "understand",\n  bta: "explain", btana: "explain", kr: "do", krdo: "do", krna: "do",\n  "kya-kru": "what should", "kya-karu": "what should",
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
    .replace(/discord\.js/g, "discordjs")
    .replace(/node\.js/g, "nodejs")
    .replace(/[^\p{L}\p{N}+#\s-]/gu, " ")
    .split(/\s+/)
    .filter((word) => word.length > 1 && !stopWords.has(word));
  const expanded = [];
  for (const word of raw) {
    const alias = aliases.get(word);
    if (alias) expanded.push(...alias.split(/\s+/));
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
  const endMarker = "\n[conservative typo/short-form normalization]";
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
      : (item.parts || []).map((part) => part?.text || "").join("\n");
    const extracted = extractOriginalUserText(content);
    if (extracted) return extracted;
  }
  return "";
}

function editDistanceOne(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else { i++; j++; }
  }
  if (i < a.length || j < b.length) edits++;
  return edits <= 1;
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
      continue;
    }
    // Recover one-character typos without making short/common words fuzzy.
    if (token.length >= 5) {
      const near = document.terms.find((candidate) =>
        candidate.length >= 4 && editDistanceOne(token, candidate)
      );
      if (near) {
        score += 0.55;
        matched.add(token);
      }
    }
  }
  const uniqueQuery = new Set(queryTokens);
  const coverage = matched.size / Math.max(1, uniqueQuery.size);
  const phrase = document.phraseText.includes(query.toLowerCase().trim()) ? 3 : 0;
  return { score: score + phrase, coverage, matched: matched.size };
}

function conversationalReply(text) {
  const value = String(text || "").trim().toLowerCase().replace(/[!?.,]+$/g, "");
  if (/^(hi|hello|hey|hii|heyy|good morning|good afternoon|good evening|namaste|hola)(\\s+.*)?$/.test(value)) {
    return "Hey! I'm here. Tell me what you're working on or what you want to know, and I'll do my best to help.";
  }
  if (/^(thanks|thank you|thx|ty|shukriya|dhanyavaad)(\\s+.*)?$/.test(value)) {
    return "You're welcome! Glad that helped. What matters is that the answer actually solves the problem.";
  }
  if (/^(bye|goodbye|see you|see ya|good night|gn)(\\s+.*)?$/.test(value)) {
    return "See you! Take care, and good luck with what you're building.";
  }
  if (/^(how are you|how r u|kaise ho|kese ho|sab thik)(\\s+.*)?$/.test(value)) {
    return "I'm running and ready to help. I don't have feelings or a day to report, but the service is here.";
  }
  if (/^(sorry|my bad| गलती हो गई)$/.test(value)) {
    return "No worries. Tell me what you meant, and I'll follow along.";
  }
  if (/^(what can you do|what are your capabilities|how can you help|help me|tum kya kar sakte ho|aap kya kar sakte ho)$/.test(value)) {
    return "I can currently help with the topics in my local knowledge pack, especially Discord bots and discord.js, JavaScript/Node.js, APIs, databases, Git/GitHub, hosting, security basics, and Uranium. I can keep context across short follow-ups. I cannot browse the web, inspect live Discord data, or execute bot/GitHub/Render actions yet.";
  }
  return null;
}

function shapeAnswer(question, answer) {
  const value = String(question || "").toLowerCase();
  if (/^\\s*(how|kaise|kese|kis tarah)\\b/.test(value)) return "Here's the practical explanation:\\n\\n" + answer;
  if (/^\\s*(why|kyun|kyu)\\b/.test(value)) return "The reason is:\\n\\n" + answer;
  if (/^\\s*(what|kya|define|explain|samjhao|batao)\\b/.test(value)) return "In short:\\n\\n" + answer;
  return answer;
}

export function answerLocally(input, history = []) {
  const text = String(input || "").trim();
  if (!text) return { answer: "Send me a question and I'll try to help.", source: "local" };

  const prior = previousUserText(history);
  const isFollowUp = Boolean(prior) && (
    text.length < 55 ||
    /\b(it|that|this|they|them|there|then|also|and|what about|how about|why|how)\b/i.test(text) ||
    /\b(ye|wo|uska|iska|unka|phir|aur|toh|kaise|kyu)\b/i.test(text)
  );
  const query = isFollowUp ? prior + " " + text : text;
  const normalized = query.toLowerCase();

  if (/^(hi|hello|hey|hii|good morning|good evening)[!.\s]*$/i.test(text)) {
    return { answer: "Hello! I'm Uranium Brain, running locally inside the Uranium AI service. Ask me about Discord, JavaScript, Node.js, APIs, databases, Git, hosting, security, or the Uranium project.", source: "local" };
  }
  if (/\b(who are you|what are you|your name)\b/.test(normalized)) {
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
    const composed = shapeAnswer(text, best.document.answer);
    const answer = isFollowUp
      ? "Continuing from your previous question:\\n\\n" + composed
      : composed;
    return {
      answer,
      source: "uranium-curated-knowledge",
      topic: best.document.topic,
      confidence: Number(Math.min(0.96, best.rank.coverage * 0.7 + best.rank.score / 20).toFixed(2)),
      ...(isFollowUp ? { contextUsed: true } : {})
    };
  }

  return {
    answer: "I want to give you a useful answer, not make one up. I couldn't find enough reliable information in my current knowledge pack for this question. Try adding a little context or naming the topic more specifically. I can currently cover Discord/discord.js, JavaScript/Node.js, APIs, databases, Git/GitHub, hosting, security basics, AI concepts, and Uranium. New topics are not learned automatically yet.",
    source: "local-fallback",
    needsTraining: true,
    ...(isFollowUp ? { contextUsed: true } : {})
  };
}

export const brainInfo = {
  name: "Uranium Brain",
  version: "0.4.0",
  engine: "local-conversation-aware-retrieval",
  externalModelRequired: false,
  neuralModelTrained: false,
  knowledgeDocuments: indexedKnowledge.length,
  topics: indexedKnowledge.map((item) => item.topic),
  features: ["hinglish-query-normalization", "follow-up-context", "knowledge-gap-detection", "fuzzy-typo-recovery", "conversational-intents", "question-aware-answer-shaping"]
};
