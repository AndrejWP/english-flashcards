import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const feedPath = new URL("../data/community.json", import.meta.url);
const phraseQueries = [
  "could you", "train station", "would you mind", "look forward to", "take your time",
  "what do you think", "next week", "on the way", "have you ever", "can we meet",
  "a cup of tea", "what time", "the meeting", "thank you", "by the way", "it depends",
  "see you", "how long", "do you mind", "on my way", "at the airport", "help me",
];
const license = "CC BY 2.0 FR";
const excluded = /\b(?:fuck\w*|shit\w*|damn|bitch|kill\w*|murder\w*|rape\w*|sex\w*|nazi\w*|cocaine|suicide)\b/iu;
const allowedSentence = /^[\p{L}\d][\p{L}\p{M}\d ,.'‘’?!—\-()]+[.!?]$/u;

function reference(id, suffix = "") {
  return { name: "Tatoeba" + suffix + " · " + id, url: "https://tatoeba.org/en/sentences/show/" + id, license };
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
      && /^[\p{L}\d][\p{L}\p{M}\d ,.'‘’«»?!—\-()]+[.!?]$/u.test(value.text)
      && /[А-Яа-яЁё]/u.test(value.text) && value.text.length <= 180) return value;
  if (value.rus) return russianTranslation(value.rus);
  return null;
}

export function extractPhrases(response, query) {
  const rows = response.data ?? response.results ?? response.sentences ?? response;
  if (!Array.isArray(rows)) throw new Error("Unrecognised Tatoeba response");

  const cards = [];
  for (const row of rows) {
    const english = row.text?.trim();
    if (!english || english.length > 100 || english.split(/\s+/).length > 11 || !allowedSentence.test(english) || excluded.test(english)
        || !english.toLowerCase().includes(query) || !/^\d+$/.test(String(row.id))) continue;
    const translation = russianTranslation(row.translations);
    if (!translation) continue;

    cards.push({
      key: String(row.id), topic: "community", english, translation: translation.text,
      example: "", references: [reference(row.id), reference(translation.id, " · перевод")],
    });
  }
  return cards;
}

async function requestPhrases(search, query) {
  const response = await fetch(search, { signal: AbortSignal.timeout(14000) });
  if (!response.ok) {
    const body = await response.text();
    const summary = body.startsWith("<") ? "" : body.replace(/\s+/g, " ").slice(0, 250);
    throw new Error("Tatoeba returned HTTP " + response.status + " " + summary);
  }
  return extractPhrases(await response.json(), query);
}

async function fetchPhrases(query) {
  const search = new URL("https://api.tatoeba.org/v1/sentences");
  search.search = new URLSearchParams({
    lang: "eng", q: '"' + query + '"', "trans:lang": "rus", sort: "words",
  });
  try {
    const cards = await requestPhrases(search, query);
    if (cards.length) return cards;
  } catch (error) {
    console.warn("Tatoeba v1 · " + error.message);
  }

  const compatible = new URL("https://tatoeba.org/en/api_v0/search");
  compatible.search = new URLSearchParams({
    from: "eng", to: "rus", trans_to: "rus", trans_filter: "limit", trans_link: "direct",
    query: '"' + query + '"', word_count_min: "4", word_count_max: "10",
  });
  return requestPhrases(compatible, query);
}

async function update() {
  const previous = JSON.parse(await readFile(feedPath, "utf8"));
  const week = Math.floor(Date.now() / (7 * 86400000));
  const start = week % phraseQueries.length;
  const cards = previous.cards.slice();
  const seen = new Set(cards.map(card => card.english.toLowerCase()));
  let added = 0;
  let failures = 0;
  for (let offset = 0; offset < 6 && added < 18; offset++) {
    const query = phraseQueries[(start + offset) % phraseQueries.length];
    const phrases = await fetchPhrases(query).catch(error => {
      failures++;
      console.warn(query + ": " + error.message);
      return [];
    });
    for (const phrase of phrases) {
      const key = phrase.english.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      cards.push(phrase);
      if (++added === 18) break;
    }
  }
  if (failures === 6) throw new Error("Tatoeba could not be reached. The previous feed is unchanged.");
  if (!added) {
    console.log("The current queries did not produce new usable phrases.");
    return;
  }
  const snapshot = { updatedAt: new Date().toISOString().slice(0, 10), cards };
  await writeFile(feedPath, JSON.stringify(snapshot, null, 2) + "\n");
  console.log("Added " + added + " phrases. Total " + cards.length + ".");
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await update();
