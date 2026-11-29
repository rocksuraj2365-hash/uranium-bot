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
  assert.match(result.answer, /don't have enough verified knowledge/i);
});

test("reports a larger local knowledge corpus", () => {
  assert.equal(brainInfo.externalModelRequired, false);
  assert.ok(brainInfo.knowledgeDocuments >= 35);
});
