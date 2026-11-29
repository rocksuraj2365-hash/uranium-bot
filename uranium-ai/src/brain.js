import knowledge from "./knowledge.json" with { type: "json" };

const stopWords = new Set([
  "the","a","an","is","are","was","were","to","for","of","and","or","in","on","with",
  "how","what","why","can","you","i","my","me","please","bhai","bro","tell","explain",
  "about","does","do","it","this","that","your","our","we","they","their","from","at",
  "be","as","by","when","where","which","who","will","would","should","could"
]);

function tokens(value) {
  return String(value || "").toLowerCase()
    .replace(/discord\\.js/g, "discordjs")
    .replace(/node\\.js/g, "nodejs")
    .replace(/[^a-z0-9+#\\s-]/g, " ")
    .split(/\\s+/)
    .filter((word) => word.length > 1 && !stopWords.has(word));
}

function documentTerms(document) {
  return [...new Set([
    ...tokens(document.topic.replaceAll("-", " ")),
    ...document.terms.flatMap(tokens),
    ...tokens(document.answer)
  ])];
}

const indexedKnowledge = knowledge.map((document) => ({
  ...document,
  terms: documentTerms(document),
  phraseText: [document.topic, ...document.terms].join(" ").toLowerCase()
}));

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
  const coverage = matched.size / Math.max(1, new Set(queryTokens).size);
  const phrase = document.phraseText.includes(query.toLowerCase().trim()) ? 3 : 0;
  return { score: score + phrase, coverage, matched: matched.size };
}

export function answerLocally(input, history = []) {
  const text = String(input || "").trim();
  const normalized = text.toLowerCase();
  if (!text) return { answer: "Send me a question and I'll try to help.", source: "local" };

  if (/^(hi|hello|hey|hii|good morning|good evening)[!.\\s]*$/i.test(text)) {
    return { answer: "Hello! I'm Uranium Brain, running locally inside the Uranium AI service. Ask me about Discord, JavaScript, Node.js, APIs, databases, security, AI concepts, or the Uranium project.", source: "local" };
  }
  if (/\\b(who are you|what are you|your name)\\b/.test(normalized)) {
    return { answer: "I'm Uranium Brain, the locally implemented assistant engine for the Uranium project. I use an original retrieval engine and a curated local knowledge corpus. I am not yet a trained neural language model.", source: "local" };
  }

  const queryTokens = tokens(text);
  let best = null;
  let bestRank = { score: 0, coverage: 0, matched: 0 };
  for (const document of indexedKnowledge) {
    const rank = rankDocument(text, queryTokens, document);
    if (rank.score > bestRank.score) {
      best = document;
      bestRank = rank;
    }
  }

  const enoughEvidence = best && bestRank.matched >= 2 &&
    (bestRank.coverage >= 0.28 || bestRank.score >= 4.5);
  if (enoughEvidence) {
    return {
      answer: best.answer,
      source: "uranium-curated-knowledge",
      topic: best.topic,
      confidence: Number(Math.min(0.96, bestRank.coverage * 0.7 + bestRank.score / 20).toFixed(2))
    };
  }

  return {
    answer: "I don't have enough verified knowledge to answer that accurately yet. I won't invent an answer. My current knowledge pack covers Discord and discord.js, JavaScript and Node.js, APIs, databases, Git, hosting, security, AI basics, and Uranium. This question has been marked as a knowledge gap for future improvement.",
    source: "local-fallback",
    needsTraining: true,
    ...(history.length ? { contextReceived: true } : {})
  };
}

export const brainInfo = {
  name: "Uranium Brain",
  version: "0.2.0",
  engine: "local-ranked-retrieval",
  externalModelRequired: false,
  knowledgeDocuments: indexedKnowledge.length,
  topics: indexedKnowledge.map((item) => item.topic)
};
