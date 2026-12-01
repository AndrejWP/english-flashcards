import { cardDetails, normalizeTerm } from "./catalog.js";

const partsOfSpeech = {
  adjective: "прилагательное", adverb: "наречие", noun: "существительное",
  verb: "глагол", preposition: "предлог", conjunction: "союз",
  interjection: "междометие", pronoun: "местоимение", phrase: "выражение",
};

function uniqueSenses(senses) {
  const seen = new Set();
  return senses.filter(({ pos, translation, definition }) => {
    const key = [pos, translation, definition].join("|");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function dictionarySenses(entries, { translatedFirst = true } = {}) {
  const senses = [];
  function collect(children, pos) {
    for (const sense of children ?? []) {
      const tags = sense.tags ?? [];
      if (["obsolete", "archaic"].some(tag => tags.includes(tag))) continue;
      const translation = [...new Set((sense.translations ?? [])
        .filter(item => ["ru", "rus"].includes(item.language?.code))
        .map(item => item.word?.trim())
        .filter(Boolean))].slice(0, 5).join(", ");
      const example = (sense.examples ?? []).find(value => typeof value === "string" && value.trim()) ?? "";
      const definition = sense.definition?.trim() ?? "";
      if (translation || definition || example) senses.push({ pos, translation, definition, example });
      collect(sense.subsenses, pos);
    }
  }
  for (const entry of entries ?? []) {
    collect(entry.senses, partsOfSpeech[entry.partOfSpeech] ?? entry.partOfSpeech ?? "");
  }
  const unique = uniqueSenses(senses);
  return translatedFirst ? unique.sort((a, b) => Number(Boolean(b.translation)) - Number(Boolean(a.translation))) : unique;
}

function labelledReference(name, url, license) {
  return { name, url, license };
}

async function translatePhrase(phrase, request) {
  const url = new URL("https://api.mymemory.translated.net/get");
  url.searchParams.set("q", phrase);
  url.searchParams.set("langpair", "en|ru");
  if (new TextEncoder().encode(phrase).length > 500) return "";
  const response = await request(url, { signal: AbortSignal.timeout(6500) });
  if (!response.ok) return "";
  const data = await response.json();
  const text = data.responseData?.translatedText?.trim() ?? "";
  return Number(data.responseStatus) === 200 && /[А-Яа-яЁё]/u.test(text) ? text : "";
}

export async function lookupWord(term, catalog, request = fetch) {
  const folded = normalizeTerm(term).replace(/^to /, "").replace(/[.!?]$/, "");
  const exact = catalog.filter(card =>
    normalizeTerm(card.english).replace(/^to /, "").replace(/[.!?]$/, "") === folded);
  if (exact.length) {
    const card = exact.find(item => item.topic === "meanings") ?? exact[0];
    const irregular = exact.find(item => item.details?.forms);
    return {
      english: term, translation: card.translation, example: card.example,
      details: cardDetails({ ...card.details, forms: card.details?.forms ?? irregular?.details.forms }),
    };
  }

  const references = [];
  let senses = [];
  try {
    const endpoint = "https://freedictionaryapi.com/api/v1/entries/en/" + encodeURIComponent(folded) + "?translations=true";
    const response = await request(endpoint, { signal: AbortSignal.timeout(6500) });
    if (response.ok) {
      const data = await response.json();
      senses = dictionarySenses(data.entries);
      if (senses.length) {
        references.push(labelledReference("Wiktionary", "https://en.wiktionary.org/wiki/" + encodeURIComponent(folded), "CC BY-SA 4.0"));
      }
    }
  } catch {
    // The editable fields remain available when a dictionary request fails.
  }

  const bilingual = senses.find(sense => sense.translation);
  let translation = bilingual?.translation ?? "";
  if (!translation) {
    translation = await translatePhrase(term, request).catch(() => "");
    if (translation) references.push(labelledReference("MyMemory · машинный перевод", "https://mymemory.translated.net/", ""));
  }
  return { english: term, translation, example: bilingual?.example || "",
    details: cardDetails({ senses: senses.slice(0, 48), references }) };
}
