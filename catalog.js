import { identifyCards, parseCards } from "./study.js";

export const topics = [
  { id: "modals", title: "Модальные глаголы", description: "Умение, вероятность, разрешения и советы", mark: "can", color: "lilac" },
  { id: "irregular", title: "Неправильные глаголы", description: "Три формы и задания на Past Simple и V3", mark: "V₃", color: "blue" },
  { id: "phrases", title: "Разговорные фразы", description: "Встречи, просьбы, поездки и разговоры", mark: "Hi", color: "green" },
  { id: "phrasal", title: "Фразовые глаголы", description: "От look up до work out", mark: "up", color: "peach" },
  { id: "meanings", title: "Слова с разными значениями", description: "Один английский термин в разных ситуациях", mark: "Aa", color: "pink" },
  { id: "everyday", title: "Повседневные слова", description: "Еда, планы, встречи и бытовые дела", mark: "Ab", color: "yellow" },
  { id: "community", title: "Фразы из Tatoeba", description: "Короткие предложения с переводом из открытого корпуса", mark: "EN", color: "blue" },
  { id: "dictionary", title: "Слова из Wiktionary", description: "Новые слова с переводом, значениями и примерами", mark: "Aa", color: "pink" },
];

export function normalizeTerm(text) {
  return text.normalize("NFKC").toLowerCase().trim().replace(/[‘’]/g, "'").replace(/\s+/g, " ");
}

export function searchCards(cards, query) {
  const search = normalizeTerm(query).replaceAll("\u0301", "");
  if (!search) return cards;
  return cards.filter((card) => {
    const text = [
      card.english, card.translation, ...(card.details?.forms ?? []),
      ...(card.details?.senses ?? []).map((sense) => sense.translation),
    ].join(" ");
    return normalizeTerm(text).replaceAll("\u0301", "").includes(search);
  });
}

export function cardDetails(source = {}) {
  const details = {};
  if (source.senses?.length) details.senses = source.senses;
  if (source.forms?.length === 3) details.forms = source.forms;
  if (source.note) details.note = source.note;
  if (source.references?.length) details.references = source.references;
  return details;
}

export function buildCatalog(cards, previous = []) {
  const catalog = cards.map(({ topic, english, translation, example = "", key, ...detail }) => ({
    id: "catalog:" + topic + ":" + (key ?? normalizeTerm(english)),
    english, translation, example, topic, origin: "catalog", details: cardDetails(detail),
  }));
  return [...catalog, ...previous.map(({ id, ...card }) => ({
    ...card, id: "catalog:everyday:" + id, legacyId: id, topic: "everyday", origin: "catalog",
  }))];
}

async function optionalFeed(url, options = {}) {
  try {
    const response = await fetch(url, options);
    if (!response.ok) return null;
    const feed = await response.json();
    return Array.isArray(feed.cards) ? feed : null;
  } catch {
    return null;
  }
}

export async function loadCatalog(onReady) {
  const [starter, data, bundled] = await Promise.all([
    fetch("./cards.tsv"), fetch("./data/catalog.json"), optionalFeed("./data/community.json", { cache: "no-cache" }),
  ]);
  if (!starter.ok || !data.ok) throw new Error("Catalogue unavailable");
  const previous = await identifyCards(parseCards(await starter.text(), "tsv").cards);
  const base = await data.json();
  const withFeed = feed => buildCatalog([...base, ...[...(feed?.cards ?? [])].reverse()], previous);
  onReady(withFeed(bundled), bundled?.updatedAt);

  const source = "https://raw.githubusercontent.com/AndrejWP/english-flashcards/main/data/community.json";
  const community = await optionalFeed(source, { signal: AbortSignal.timeout(6000), cache: "no-cache" });
  if (community?.cards.length > (bundled?.cards.length ?? 0)) {
    onReady(withFeed(community), community.updatedAt);
  }
}

export function formAnswerMatches(answer, forms) {
  return String(forms).split("/").some(form => normalizeTerm(answer) === normalizeTerm(form));
}
