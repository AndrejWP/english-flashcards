import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { normalizeTerm } from "../catalog.js";
import { dictionarySenses } from "../lexicon.js";

const feedPath = new URL("../data/community.json", import.meta.url);
const cataloguePath = new URL("../data/catalog.json", import.meta.url);
const starterPath = new URL("../cards.tsv", import.meta.url);
const phraseQueries = [
  "could you", "train station", "would you mind", "look forward to", "take your time",
  "what do you think", "next week", "on the way", "have you ever", "can we meet",
  "a cup of tea", "what time", "the meeting", "thank you", "by the way", "it depends",
  "see you", "how long", "do you mind", "on my way", "at the airport", "help me",
];
const license = "CC BY 2.0 FR";
const excluded = /\b(?:fuck\w*|shit\w*|damn|bitch|kill\w*|murder\w*|rape\w*|sex\w*|nazi\w*|cocaine|suicide)\b/iu;
const allowedSentence = /^[\p{L}\d][\p{L}\p{M}\d ,.'‘’?!—\-()]+[.!?]$/u;
const partsOfSpeech = new Set(["существительное", "глагол", "прилагательное", "наречие"]);
const inflection = /^(?:alternative (?:form|spelling) of|plural of|(?:simple )?past tense (?:and past participle )?of|simple past (?:tense )?(?:and past participle )?of|(?:present|past) participle of|(?:third.person singular|comparative|superlative).*?\bof)\b/iu;
const dictionaryNote = /^(?:(?:near[- ]?)?(?:synonyms?|antonyms?)|(?:coordinate|related|derived) terms?|hyponyms?|hypernyms?|see also)\s*:/iu;
const commonWords = new Set((
  "about after again almost also always another because before being between both cannot could does doing down each " +
  "either else even every from going good have here into just kind know like make many maybe more most much must only " +
  "other over really said same since some something still such take tell than that them then there these they thing " +
  "think this those through time very want well were what when where which while will with without would your"
).split(" "));

function reference(sentence, suffix = "") {
  const author = sentence.owner ?? sentence.user?.username;
  return {
    name: "Tatoeba" + suffix + " · " + (typeof author === "string" && author ? author + " · " : "") + sentence.id,
    url: "https://tatoeba.org/en/sentences/show/" + sentence.id,
    license: sentence.license === "CC0 1.0" ? sentence.license : license,
  };
}

function russianTranslation(value) {
  if (Array.isArray(value)) {
    for (const item of value) {
      const translation = russianTranslation(item);
      if (translation) return translation;
    }
    return null;
  }
  if (!value || typeof value !== "object") return null;
  if ([value.lang, value.language, value.language?.code].includes("rus")
      && typeof value.text === "string" && /^\d+$/.test(String(value.id)) && value.is_direct !== false
      && value.is_unapproved !== true
      && /^[\p{L}\d][\p{L}\p{M}\d ,.'‘’«»?!—\-()]+[.!?]$/u.test(value.text)
      && /[А-Яа-яЁё]/u.test(value.text) && value.text.length <= 180) return value;
  if (value.rus) return russianTranslation(value.rus);
  return null;
}

export function extractPhrases(response, query = "") {
  const rows = response.data ?? response.results ?? response.sentences ?? response;
  if (!Array.isArray(rows)) throw new Error("Unrecognised Tatoeba response");

  const cards = [];
  for (const row of rows) {
    const english = typeof row?.text === "string" ? row.text.trim() : "";
    if (!english || english.length > 100 || english.split(/\s+/).length > 11 || !allowedSentence.test(english)
        || excluded.test(english) || row.is_unapproved === true || !normalizeTerm(english).includes(query)
        || !/^\d+$/.test(String(row.id))) continue;
    const translation = russianTranslation(row.translations);
    if (!translation) continue;

    cards.push({
      key: String(row.id), topic: "community", english, translation: translation.text,
      example: "", references: [reference(row), reference(translation, " · перевод")],
    });
  }
  return cards;
}

export function dictionaryCandidates(phrases, known) {
  const candidates = new Map();
  for (const phrase of phrases) {
    const seen = new Set();
    for (const match of phrase.english.matchAll(/[A-Za-z]+(?:[-'’][A-Za-z]+)*/g)) {
      const word = match[0].toLowerCase();
      if (!/^[a-z]{4,16}$/.test(word) || commonWords.has(word) || known.has(word) || seen.has(word)
          || excluded.test(word) || (match.index > 0 && /^[A-Z]/.test(match[0]))) continue;
      seen.add(word);
      const candidate = candidates.get(word) ?? { word, phrase, occurrences: 0 };
      candidate.occurrences++;
      candidates.set(word, candidate);
    }
  }
  return [...candidates.values()].sort((first, second) => second.occurrences - first.occurrences);
}

export function dictionaryCard(word, entries, phrase) {
  if (!Array.isArray(entries)) return null;
  const definitions = dictionarySenses(entries, { translatedFirst: false })
    .filter(sense => partsOfSpeech.has(sense.pos) && sense.definition);
  const usable = sense => !inflection.test(sense.definition) && /[А-Яа-яЁё]/u.test(sense.translation)
    && sense.translation.length <= 130 && sense.definition.length <= 280 && !excluded.test(sense.definition);
  // A translation of a secondary sense alone is not enough for a new study card.
  if (!definitions.length || !usable(definitions[0])) return null;
  const senses = definitions.filter(usable)
    .slice(0, 4)
    .map(sense => ({
      ...sense, example: sense.example.length <= 150 && !dictionaryNote.test(sense.example)
        && !excluded.test(sense.example) ? sense.example : "",
    }));

  const references = [
    { name: "Wiktionary", url: "https://en.wiktionary.org/wiki/" + encodeURIComponent(word), license: "CC BY-SA 4.0" },
    { name: "FreeDictionaryAPI.com", url: "https://freedictionaryapi.com/" },
  ];
  const card = { key: word, topic: "dictionary", english: word, translation: senses[0].translation, senses, references };
  if (definitions.length === 1 && !senses[0].example && phrase) {
    card.example = phrase.english;
    card.note = "Перевод примера из Tatoeba — " + phrase.translation;
    references.push(...phrase.references);
  }
  return card;
}

async function requestJson(url, timeout) {
  const response = await fetch(url, { signal: AbortSignal.timeout(timeout) });
  if (!response.ok) throw new Error("HTTP " + response.status);
  return response.json();
}

async function fetchPhrases(query, day) {
  const search = new URL("https://api.tatoeba.org/v1/sentences");
  search.search = new URLSearchParams({
    lang: "eng", sort: "random", limit: "25", word_count: "4-10",
    is_unapproved: "no", is_orphan: "no",
    "trans:lang": "rus", "trans:is_direct": "yes", "trans:is_unapproved": "no",
  });
  if (query) search.searchParams.set("q", '"' + query + '"');
  try {
    return extractPhrases(await requestJson(search, 14000), query);
  } catch (error) {
    console.warn("Tatoeba v1 · " + error.message);
  }

  const compatible = new URL("https://tatoeba.org/en/api_v0/search");
  compatible.search = new URLSearchParams({
    from: "eng", to: "rus", trans_to: "rus", trans_filter: "limit", trans_link: "direct",
    query: query ? '"' + query + '"' : "", word_count_min: "4", word_count_max: "10",
    page: String(1 + day % 3),
  });
  return extractPhrases(await requestJson(compatible, 14000), query);
}

async function fetchDictionaryCard({ word, phrase }) {
  const url = "https://freedictionaryapi.com/api/v1/entries/en/" + encodeURIComponent(word) + "?translations=true";
  const { entries } = await requestJson(url, 6500);
  return dictionaryCard(word, entries, phrase);
}

export async function extendFeed(previous, starter, { loadPhrases, loadWord, date = new Date() }) {
  const day = Math.floor(date.getTime() / 86400000);
  const start = day % phraseQueries.length;
  const queries = ["", phraseQueries[start], phraseQueries[(start + 7) % phraseQueries.length]];
  const batches = await Promise.allSettled(queries.map(query => loadPhrases(query, day)));
  for (const outcome of batches) if (outcome.status === "rejected") console.warn("Tatoeba · " + outcome.reason.message);
  if (batches.every(outcome => outcome.status === "rejected")) throw new Error("Tatoeba could not be reached");

  const cards = [...previous.cards];
  const known = new Set([...starter, ...cards.map(card => card.english)].map(normalizeTerm));
  const keys = new Set(cards.map(card => card.topic + ":" + card.key));
  const groups = batches.filter(outcome => outcome.status === "fulfilled").map(outcome => outcome.value);
  const candidates = new Map();
  for (let index = 0; groups.some(group => index < group.length); index++) {
    for (const group of groups) {
      const card = group[index];
      if (card && !candidates.has(card.key)) candidates.set(card.key, card);
    }
  }
  let phrases = 0;
  let words = 0;
  function append(card) {
    const term = normalizeTerm(card.english);
    const key = card.topic + ":" + card.key;
    if (known.has(term) || keys.has(key)) return false;
    cards.push(card);
    known.add(term);
    keys.add(key);
    return true;
  }
  for (const phrase of candidates.values()) {
    if (append(phrase) && ++phrases === 12) break;
  }

  const terms = dictionaryCandidates(candidates.values(), known).slice(0, 30);
  for (let offset = 0; offset < terms.length && words < 8; offset += 3) {
    const matches = await Promise.allSettled(terms.slice(offset, offset + 3).map(loadWord));
    let limited = false;
    for (const match of matches) {
      if (match.status === "rejected") {
        limited ||= match.reason.message === "HTTP 429";
        continue;
      }
      if (match.value && append(match.value) && ++words === 8) break;
    }
    if (limited) {
      console.warn("Dictionary temporarily returned HTTP 429; using this batch's available translations.");
      break;
    }
  }

  const feed = phrases || words ? { updatedAt: date.toISOString().slice(0, 10), cards } : previous;
  return { feed, phrases, words };
}

async function update() {
  const [previous, catalogue, starter] = await Promise.all([
    readFile(feedPath, "utf8").then(JSON.parse),
    readFile(cataloguePath, "utf8").then(JSON.parse),
    readFile(starterPath, "utf8"),
  ]);
  const known = [...catalogue.map(card => card.english), ...starter.split(/\r?\n/).map(line => line.split("\t")[0])];
  const { feed, phrases, words } = await extendFeed(previous, known, {
    loadPhrases: fetchPhrases, loadWord: fetchDictionaryCard,
  });
  if (feed !== previous) await writeFile(feedPath, JSON.stringify(feed, null, 2) + "\n");
  console.log("New phrases: " + phrases + ". New dictionary words: " + words + ". Total: " + feed.cards.length + ".");
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await update();
