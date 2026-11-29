import test from "node:test";
import assert from "node:assert/strict";
import { answerLocally, brainInfo } from "./brain.js";

test("identifies itself as Uranium Brain", () => {
  const result = answerLocally("Who are you?");
  assert.match(result.answer, /Uranium Brain/);
});

test("answers Discord.js questions from local knowledge", () => {
  const result = answerLocally("How do Discord.js slash commands work?");
  assert.equal(result.topic, "discord-slash-commands");
  assert.match(result.answer, /interactionCreate/);
});

test("understands a common Hinglish Discord bot question", () => {
  const result = answerLocally("Bhai Discord bot kaise banao?");
  assert.equal(result.topic, "discord-bot-setup");
  assert.match(result.answer, /Developer Portal/);
});

test("understands Hinglish GitHub pull request phrasing", () => {
  const result = answerLocally("GitHub PR kaise merge karu?");
  assert.equal(result.topic, "github-pull-requests");
  assert.match(result.answer, /feature branch/);
});

test("uses earlier user context for short follow-up questions", () => {
  const history = [
    { role: "user", content: "How do Discord.js slash commands work?" },
    { role: "assistant", content: "They are registered with Discord." }
  ];
  const result = answerLocally("And how do I register them?", history);
  assert.equal(result.topic, "discord-slash-commands");
  assert.equal(result.contextUsed, true);
  assert.match(result.answer, /Continuing from your previous question/);
});

test("answers API security questions", () => {
  const result = answerLocally("How should I protect a private API key?");
  assert.equal(result.topic, "api-authentication");
  assert.match(result.answer, /authorization/i);
});

test("answers database safety questions", () => {
  const result = answerLocally("How do I use parameterized SQL database queries?");
  assert.equal(result.topic, "database-sql");
  assert.match(result.answer, /parameterized SQL/i);
});

test("answers Render deployment questions", () => {
  const result = answerLocally("How do I check a Render deploy?");
  assert.equal(result.topic, "render-deploy");
  assert.match(result.answer, /health endpoint/i);
});

test("answers AI training versus retrieval questions", () => {
  const result = answerLocally("Is retrieval the same as training a neural language model?");
  assert.equal(result.topic, "ai-model-basics");
  assert.match(result.answer, /Training adjusts/i);
});

test("does not invent answers outside its knowledge", () => {
  const result = answerLocally("Explain quantum field theory");
  assert.equal(result.needsTraining, true);
  assert.match(result.answer, /couldn't find enough reliable information/i);
});

test("reports the current engine honestly", () => {
  assert.equal(brainInfo.externalModelRequired, false);
  assert.equal(brainInfo.neuralModelTrained, false);
  assert.ok(brainInfo.knowledgeDocuments >= 45);
  assert.ok(brainInfo.features.includes("follow-up-context"));
});


test("responds naturally to greetings, thanks, and capability questions", () => {
  assert.match(answerLocally("Hey!").answer, /I'm here/);
  assert.match(answerLocally("Thanks bhai").answer, /welcome/i);
  assert.match(answerLocally("What can you do?").answer, /Discord bots/);
});

test("recovers a one-character typo in a supported technical question", () => {
  const result = answerLocally("How do Discord.js slash comand work?");
  assert.equal(result.topic, "discord-slash-commands");
  assert.match(result.answer, /interactionCreate/);
});

test("shapes a matched explanation to the question style", () => {
  const result = answerLocally("How do I check a Render deploy?");
  assert.match(result.answer, /^Here's the practical explanation:/);
});

test("gives a helpful, honest fallback for unsupported topics", () => {
  const result = answerLocally("Tell me about an obscure topic outside the knowledge pack");
  assert.equal(result.needsTraining, true);
  assert.match(result.answer, /couldn't find enough reliable information/i);
});
