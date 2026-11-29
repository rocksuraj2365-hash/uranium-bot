import test from "node:test";
import assert from "node:assert/strict";
import { answerLocally, brainInfo } from "./brain.js";

test("identifies itself as Uranium Brain", () => {
  const result = answerLocally("Who are you?");
  assert.match(result.answer, /Uranium Brain/);
});

test("answers Discord.js questions from local knowledge", () => {
  const result = answerLocally("How do Discord.js slash commands work?");
  assert.equal(result.topic, "discord-js");
  assert.match(result.answer, /interactionCreate/);
});

test("does not invent answers outside its knowledge", () => {
  const result = answerLocally("Explain quantum field theory");
  assert.equal(result.needsTraining, true);
  assert.match(result.answer, /don't know that yet/i);
});

test("does not depend on an external model", () => {
  assert.equal(brainInfo.externalModelRequired, false);
});
