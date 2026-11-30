export function shuffle(items, random = Math.random) {
  const shuffled = items.slice();
  for (let index = shuffled.length - 1; index > 0; index--) {
    const other = Math.floor(random() * (index + 1));
    [shuffled[index], shuffled[other]] = [shuffled[other], shuffled[index]];
  }
  return shuffled;
}

function splitRow(row, delimiter) {
  const fields = [];
  let value = "";
  let quoted = false;
  for (let index = 0; index < row.length; index++) {
    const character = row[index];
    if (character === '"' && (quoted || !value.trim())) {
      if (quoted && row[index + 1] === '"') {
        value += '"';
        index++;
      } else {
        quoted = !quoted;
      }
    } else if (character === delimiter && !quoted) {
      fields.push(value.trim());
      value = "";
    } else {
      value += character;
    }
  }
  if (quoted) return [];
  fields.push(value.trim());
  return fields;
}

export function parseCards(text, format = "txt") {
  const lines = text.replace(/^\uFEFF/, "").split(/\r\n?|\n/);
  let delimiter = format === "tsv" ? "\t" : null;
  if (format === "csv") {
    const first = lines.find((line) => line.trim()) ?? "";
    const semicolonFields = splitRow(first, ";");
    delimiter = semicolonFields.length >= 2 && semicolonFields.length <= 3 ? ";" : ",";
  }

  const cards = [];
  const invalid = [];
  let firstRow = true;
  for (const [index, rawLine] of lines.entries()) {
    const line = rawLine.trim();
    if (!line) continue;

    const separator = delimiter ?? (rawLine.includes("\t") ? "\t" : null);
    const pair = separator ? null : line.match(/^(.+?)\s+[—–-]\s+(.+)$/);
    const fields = separator ? splitRow(rawLine, separator) : pair?.slice(1) ?? [];
    const [english, translation, example = ""] = fields;
    const isHeader = firstRow
      && /^(english|word|term|слово|английский)$/i.test(english)
      && /^(translation|definition|russian|перевод)$/i.test(translation);
    firstRow = false;
    if (isHeader) continue;

    if (!english || !translation || fields.length > 3) {
      invalid.push({ number: index + 1, line: rawLine });
      continue;
    }
    cards.push({ english, translation, example });
  }
  return { cards, invalid };
}

export async function identifyCards(cards) {
  return Promise.all(cards.map(async (card) => {
    const key = JSON.stringify([card.english.normalize("NFC").toLowerCase(), card.translation.normalize("NFC").toLowerCase()]);
    const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
    const id = Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
    return { ...card, id };
  }));
}

export function combineCards(shared, personal) {
  return Array.from(new Map([...shared, ...personal].map((card) => [card.id, card])).values());
}

const day = 24 * 60 * 60 * 1000;
const intervals = [0, 1, 3, 7, 14, 30].map((days) => days * day);
export const isMastered = (review) => (review?.step ?? 0) >= 3;
export const isDue = (review, now = Date.now()) => !review || review.nextAt <= now;

export function nextReview(previous, correct, now = Date.now()) {
  if (correct && previous && !isDue(previous, now)) {
    return { ...previous, rating: "known" };
  }
  const step = correct ? Math.min((previous?.step ?? 0) + 1, intervals.length - 1) : 0;
  const delay = correct ? intervals[step] : 10 * 60 * 1000;
  return { step, nextAt: now + delay, rating: correct ? "known" : "again" };
}

export function choiceOptions(card, candidates) {
  const alternatives = Array.from(new Set(candidates.map((item) => item.translation)));
  const wrong = shuffle(alternatives.filter((translation) => translation !== card.translation)).slice(0, 3);
  return shuffle([card.translation, ...wrong]);
}

export function matchesEnglish(answer, word) {
  const normalize = (value) => value.normalize("NFKC").toLowerCase().trim()
    .replace(/[’‘]/g, "'").replace(/[.!?]+$/, "").replace(/\s+/g, " ").replace(/^to /, "");
  return normalize(answer) === normalize(word);
}

export function cardsAsTsv(cards) {
  const quote = (field) => /["\t]/.test(field) ? '"' + field.replaceAll('"', '""') + '"' : field;
  const rows = [
    ["english", "translation", "example"],
    ...cards.map((card) => [card.english, card.translation, card.example]),
  ];
  return rows.map((row) => row.map(quote).join("\t")).join("\n") + "\n";
}
