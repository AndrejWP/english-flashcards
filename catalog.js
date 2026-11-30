import { identifyCards, parseCards } from "./study.js";

export const topics = [
  { id: "modals", title: "Модальные глаголы", description: "Умение, вероятность, разрешения и советы", mark: "can", color: "lilac" },
  { id: "irregular", title: "Неправильные глаголы", description: "Три формы и задания на Past Simple и V3", mark: "V₃", color: "blue" },
  { id: "phrases", title: "Разговорные фразы", description: "Встречи, просьбы, поездки и разговоры", mark: "Hi", color: "green" },
  { id: "phrasal", title: "Фразовые глаголы", description: "От look up до work out", mark: "up", color: "peach" },
  { id: "meanings", title: "Слова с разными значениями", description: "Один английский термин в разных ситуациях", mark: "Aa", color: "pink" },
  { id: "everyday", title: "Повседневные слова", description: "Еда, планы, встречи и бытовые дела", mark: "Ab", color: "yellow" },
  { id: "community", title: "Фразы из Tatoeba", description: "Короткие предложения с переводом из открытого корпуса", mark: "EN", color: "blue" },
];

export function normalizeTerm(text) {
  return text.normalize("NFKC").toLowerCase().trim().replace(/[‘’]/g, "'").replace(/\s+/g, " ");
}

export function searchCards(cards, query) {
  const search = normalizeTerm(query);
  if (!search) return cards;
  return cards.filter((card) => {
    const text = [
      card.english, card.translation, ...(card.details?.forms ?? []),
      ...(card.details?.senses ?? []).map((sense) => sense.translation),
    ].join(" ");
    return normalizeTerm(text).includes(search);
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

async function optionalFeed() {
  const response = await fetch("https://raw.githubusercontent.com/AndrejWP/english-flashcards/main/data/community.json", {
    signal: AbortSignal.timeout(6000),
    cache: "no-cache",
  });
  if (!response.ok) return null;
  const feed = await response.json();
  return Array.isArray(feed.cards) ? feed : null;
}

export async function loadCatalog(onReady) {
  const [starter, data] = await Promise.all([fetch("./cards.tsv"), fetch("./data/catalog.json")]);
  if (!starter.ok || !data.ok) throw new Error("Catalogue unavailable");
  const previous = await identifyCards(parseCards(await starter.text(), "tsv").cards);
  const base = await data.json();
  onReady(buildCatalog(base, previous));

  const community = await optionalFeed().catch(() => null);
  if (community?.cards.length) onReady(buildCatalog([...base, ...community.cards], previous), community.updatedAt);
}

export function formAnswerMatches(answer, forms) {
  return String(forms).split("/").some(form => normalizeTerm(answer) === normalizeTerm(form));
}
