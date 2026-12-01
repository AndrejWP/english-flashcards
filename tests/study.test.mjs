import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { buildCatalog, searchCards } from "../catalog.js";
import { generatedQuestions, tenseRound } from "../grammar-exercises.js";
import { checkBlanks, resolvedSentence } from "../grammar.js";
import { dictionarySenses, lookupWord } from "../lexicon.js";
import { dailyPlan, practicePool } from "../practice.js";
import { dictionaryCard, extendFeed, extractPhrases } from "../scripts/update-phrases.mjs";
import { identifyCards, isMastered, nextReview } from "../study.js";
import { lookupWordList, parseWordList } from "../word-list.js";

test("the same word has an independent catalogue and personal review", async () => {
  const [personal] = await identifyCards([{ english: "take", translation: "брать", example: "" }]);
  personal.origin = "personal";
  const [catalogue] = buildCatalog([], [personal]);
  const cards = [catalogue, personal];
  const now = 1700000000000;
  const old = { step: 3, rating: "known", nextAt: now + 86400000 };
  const reviews = new Map([[catalogue.id, old]]);

  assert.notEqual(catalogue.id, personal.id);
  assert.deepEqual(practicePool(cards, reviews, { source: "personal", filter: "due" }, now), [personal]);
  assert.deepEqual(practicePool(cards, reviews, { source: "catalog", filter: "mastered" }, now), [catalogue]);
  assert.deepEqual(practicePool(cards, reviews, { source: "catalog", filter: "due" }, old.nextAt), [catalogue]);
  reviews.set(catalogue.id, nextReview(old, false, old.nextAt));
  assert.equal(isMastered(reviews.get(catalogue.id)), false);
  assert.deepEqual(practicePool(cards, reviews, { source: "personal", filter: "difficult" }, now), []);
  assert.deepEqual(searchCards(cards, "брать"), cards);
});

test("daily lessons distinguish scheduled reviews from new words and start with personal additions", () => {
  const now = 1700000000000;
  const catalog = Array.from({ length: 18 }, (_, index) => ({ id: "catalog:" + index, origin: "catalog" }));
  const personal = { id: "personal", origin: "personal" };
  const reviews = new Map([
    [catalog[0].id, { nextAt: now }],
    [catalog[1].id, { nextAt: now - 1 }],
    [catalog[2].id, { nextAt: now + 1 }],
  ]);
  const plan = dailyPlan([...catalog, personal], reviews, now);
  assert.equal(plan.dueCount, 2);
  assert.equal(plan.newCount, 6);
  assert.deepEqual(plan.cards.slice(0, 3), [catalog[1], catalog[0], personal]);
  assert.ok(!plan.cards.includes(catalog[2]));

  const backlog = new Map(catalog.slice(0, 14).map(card => [card.id, { nextAt: now }]));
  const full = dailyPlan(catalog, backlog, now);
  assert.equal(full.dueCount, 14);
  assert.equal(full.newCount, 0);
  assert.deepEqual(full.cards, catalog.slice(0, 12));
});

test("dictionary examples stay with their own senses", async () => {
  const entries = [{
    partOfSpeech: "noun",
    senses: [
      { definition: "A financial institution.", translations: [{ language: { code: "ru" }, word: "банк" }] },
      { definition: "The land beside a river.", translations: [{ language: { code: "ru" }, word: "берег" }],
        examples: ["We sat on the river bank."] },
      { tags: ["archaic"], definition: "An outdated sense." },
    ],
  }];
  const senses = dictionarySenses(entries);
  assert.deepEqual(senses.map(sense => sense.translation), ["банк", "берег"]);
  const word = await lookupWord("bank", [], async () => ({ ok: true, json: async () => ({ entries }) }));
  assert.equal(word.translation, "банк");
  assert.equal(word.example, "");
  assert.equal(word.details.senses[1].example, "We sat on the river bank.");
});

test("pasted word lists keep phrases and skip empty or repeated lines", () => {
  const text = ["## To show up", "", "\\", "To choose \\", "Center\\", "• Drop counter", "5. During this time", "to  CHOOSE"].join("\r\n");
  assert.deepEqual(parseWordList(text), ["To show up", "To choose", "Center", "Drop counter", "During this time"]);
});

test("list lookups limit parallel requests and recover from individual dictionary failures", async () => {
  const words = ["show up", "choose", "drop counter", "during this time", "raw"];
  const completed = [];
  let running = 0;
  let peak = 0;
  await lookupWordList(words, async english => {
    running++;
    peak = Math.max(peak, running);
    await Promise.resolve();
    running--;
    if (english === "drop counter") throw new Error("Dictionary unavailable");
    return { english, translation: "перевод" };
  }, (index, card) => { completed[index] = card; }, new AbortController().signal);
  assert.equal(peak, 3);
  assert.deepEqual(completed.map(card => card?.english ?? null), ["show up", "choose", null, "during this time", "raw"]);
});

test("cancelling list lookup stops new requests and ignores responses still in flight", async () => {
  const controller = new AbortController();
  const requested = [];
  const reported = [];
  await lookupWordList(["one", "two", "three", "four"], async word => {
    requested.push(word);
    return { english: word };
  }, (_index, card) => {
    reported.push(card.english);
    controller.abort();
  }, controller.signal);
  assert.deepEqual(requested, ["one", "two", "three"]);
  assert.deepEqual(reported, ["one"]);
});

test("pronoun and contraction variants work with individual blanks", () => {
  const accepted = [["Did"], ["not go", "didn't go"]];
  assert.deepEqual(checkBlanks(["did", " DIDN’T GO "], accepted), [true, true]);
  assert.deepEqual(checkBlanks(["does", "didn't go"], accepted), [false, true]);
  assert.equal(resolvedSentence("What ___ you ___ yesterday?", [["did"], ["buy"]]), "What did you buy yesterday?");
});

test("every authored tense exercise has the expected number of blanks", async () => {
  const groups = JSON.parse(await readFile(new URL("../data/grammar.json", import.meta.url), "utf8"));
  assert.equal(groups.length, 12);
  for (const { exercises } of groups) {
    for (const exercise of exercises) {
      assert.equal(exercise.sentence.match(/___/g).length, exercise.answers.length);
      assert.ok(exercise.answers.every(options => options.length > 0));
    }
  }
});

test("all twelve tenses offer a fresh six-question variant", async () => {
  const groups = JSON.parse(await readFile(new URL("../data/grammar.json", import.meta.url), "utf8"));
  const catalogue = buildCatalog(JSON.parse(await readFile(new URL("../data/catalog.json", import.meta.url), "utf8")));
  for (const tense of groups) {
    const first = tenseRound(tense, { catalogue, random: () => 0.41 });
    const previous = first.map(item => item.id);
    const second = tenseRound(tense, { catalogue, previous, random: () => 0.41 });
    assert.equal(first.length, 6);
    assert.equal(second.length, 6);
    assert.equal(first.filter(item => item.id.startsWith("generated:" + tense.id + ":")).length, 4);
    assert.ok(second.every(item => !previous.includes(item.id)));
    for (const exercise of [...first, ...second]) {
      assert.equal(exercise.sentence.match(/___/g).length, exercise.answers.length);
      assert.ok(checkBlanks(exercise.answers.map(options => options[0]), exercise.answers).every(Boolean));
    }
  }
});

test("new questions use the forms from the catalogue and agree with the subject", () => {
  const catalogue = buildCatalog([{ topic: "irregular", english: "write", translation: "писать", forms: ["write", "wrote", "written"] }]);
  const answer = (id, sentence) => generatedQuestions(id, catalogue).find(item => item.sentence === sentence)?.answers;
  assert.deepEqual(answer("past-simple", "Maya ___ a report yesterday."), [["wrote"]]);
  assert.deepEqual(answer("past-simple", "___ Maya ___ a report yesterday?"), [["Did"], ["write"]]);
  assert.deepEqual(answer("present-continuous", "They ___ a report right now."), [["are writing"]]);
  assert.deepEqual(answer("present-perfect", "Maya ___ a report already."), [["has written"]]);
});

test("refresh appends at most one copy and keeps public cards linked to their sources", async () => {
  const phrases = extractPhrases({ data: [
    { id: 100, lang: "eng", text: "Could you check the invoice?", owner: "example-author",
      translations: [{ id: 101, lang: "rus", text: "Не могли бы вы проверить счёт?", is_direct: true }] },
    { id: 200, lang: "eng", text: "Could you send the invoice?",
      translations: [{ id: 201, lang: "rus", text: "Не могли бы вы отправить счёт?", is_direct: true }] },
  ] });
  const previous = { updatedAt: "2026-01-01", cards: [phrases[0]] };
  const entries = [{
    partOfSpeech: "noun",
    senses: [{ definition: "A bill for goods or services.", translations: [{ language: { code: "ru" }, word: "счёт" }] }],
  }];
  const result = await extendFeed(previous, ["check", "send"], {
    loadPhrases: async () => phrases,
    loadWord: async ({ word, phrase }) => word === "invoice" ? dictionaryCard(word, entries, phrase) : null,
    date: new Date("2026-01-02T09:00Z"),
  });
  assert.deepEqual(result.feed.cards.map(card => card.key), ["100", "200", "invoice"]);
  assert.deepEqual([result.phrases, result.words], [1, 1]);
  assert.equal(previous.cards.length, 1);
  assert.match(result.feed.cards[0].references[0].name, /example-author/);
  assert.equal(result.feed.cards[2].example, phrases[0].english);
  assert.equal(result.feed.cards[2].references.length, 4);
  assert.deepEqual(buildCatalog(result.feed.cards).map(card => card.id),
    ["catalog:community:100", "catalog:community:200", "catalog:dictionary:invoice"]);
});

test("imported words preserve the primary sense and keep examples tied to it", () => {
  const entry = {
    partOfSpeech: "noun",
    senses: [
      { definition: "A building that someone lives in." },
      { definition: "The audience in a theatre.", translations: [{ language: { code: "ru" }, word: "публи́ка" }] },
    ],
  };
  assert.equal(dictionaryCard("house", [entry]), null);
  entry.senses[0].translations = [{ language: { code: "ru" }, word: "до́м" }];
  entry.senses[0].examples = ["Near-synonyms: dwelling"];
  const encoded = dictionaryCard("house", [entry], { english: "We bought a house." });
  assert.equal(encoded.translation, "до́м");
  assert.equal(encoded.senses[0].example, "");
  assert.equal(encoded.example, undefined);
  assert.equal(searchCards(buildCatalog([encoded]), "дом").length, 1);
});

test("Tatoeba import keeps both attribution links and accepts direct Russian translations", () => {
  const result = extractPhrases({ data: [{
    id: 12, text: "Could you open the window, please?", translations: [[
      { id: 13, lang: "rus", text: "Не могли бы вы открыть окно?" },
    ]],
  }, {
    id: 14, text: "Could you find me a seat?", translations: [[
      { id: 15, lang: "rus", text: "Можешь найти мне место?", is_direct: false },
    ]],
  }] }, "could you");
  assert.equal(result.length, 1);
  assert.deepEqual(result[0].references.map(source => source.url.split("/").at(-1)), ["12", "13"]);
});
