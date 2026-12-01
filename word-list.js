import { normalizeTerm } from "./catalog.js?v=4";
import { lookupWord } from "./lexicon.js";
import { element, get, status } from "./ui.js?v=5";

export function parseWordList(text) {
  const words = new Map();
  for (const line of text.split(/\r\n?|\n/)) {
    const term = line.trim()
      .replace(/^(?:#{1,6}|[-*+•–—]|\d+[.)])\s+/u, "")
      .replace(/\\+$/u, "")
      .trim();
    const key = normalizeTerm(term);
    if (key && !words.has(key)) words.set(key, term);
  }
  return [...words.values()];
}

export async function lookupWordList(words, resolve, report, signal) {
  let next = 0;
  async function worker() {
    while (next < words.length && !signal.aborted) {
      const index = next++;
      let card = null;
      try {
        card = await resolve(words[index], signal);
      } catch {
        // Leave this row editable and continue looking up the rest of the list.
      }
      if (!signal.aborted) report(index, card);
    }
  }
  await Promise.all(Array.from({ length: Math.min(words.length, 3) }, worker));
}

function lookupWithSignal(term, catalog, signal) {
  return lookupWord(term, catalog, (url, options) => {
    if (signal.aborted) throw signal.reason;
    const requestSignal = typeof AbortSignal.any === "function" ? AbortSignal.any([signal, options.signal]) : options.signal;
    return fetch(url, { ...options, signal: requestSignal });
  });
}

function makeEntry(english) {
  const row = element("div", "list-lookup-row");
  const field = element("label", "field");
  const term = element("span", "list-lookup-term", english);
  term.lang = "en-GB";
  const input = element("input");
  input.type = "text";
  input.autocomplete = "off";
  input.setAttribute("aria-label", "Перевод для " + english);
  input.placeholder = "Впиши перевод";
  field.append(term, input);
  const example = element("p", "muted list-lookup-example");
  example.lang = "en-GB";
  example.hidden = true;
  row.append(field, example);
  return { row, input, example, card: { english, translation: "", example: "" } };
}

export function wireWordList({ catalog, save, onSaved, cardCount }) {
  const form = get("list-lookup-form");
  const input = get("list-lookup-input");
  const review = get("list-lookup-review");
  const list = get("list-lookup-rows");
  const saveButton = get("list-lookup-save");
  const retry = get("list-lookup-retry");
  const stop = get("list-lookup-stop");
  const edit = get("list-lookup-edit");
  let entries = [];
  let lookup = null;
  let saving = null;

  const translated = entry => Boolean(entry.input.value.trim());

  function updateActions() {
    const ready = entries.filter(translated).length;
    saveButton.disabled = Boolean(lookup || saving) || !ready;
    saveButton.textContent = ready ? "Сохранить " + cardCount(ready) : "Сохранить карточки";
    retry.hidden = Boolean(lookup) || ready === entries.length;
    retry.disabled = edit.disabled = Boolean(saving);
    stop.hidden = !lookup;
    edit.hidden = Boolean(lookup);
  }

  function reset() {
    lookup?.abort();
    lookup = saving = null;
    entries = [];
    form.reset();
    form.hidden = false;
    review.hidden = true;
    list.replaceChildren();
    status("list-lookup-status", "");
    status("list-input-status", "");
    updateActions();
  }

  function finishLookup() {
    let missing = 0;
    for (const entry of entries) {
      entry.input.disabled = false;
      entry.input.placeholder = "Впиши перевод";
      if (!translated(entry)) missing++;
    }
    status("list-lookup-status", missing
      ? "Без перевода осталось " + cardCount(missing) + ". Можно заполнить пропуски или сохранить готовые."
      : "Проверь переводы перед сохранением.");
    updateActions();
  }

  async function search(targets) {
    if (!targets.length) {
      finishLookup();
      return;
    }
    const request = new AbortController();
    lookup = request;
    let processed = 0;
    const showProgress = () => status("list-lookup-status", "Ищу переводы · " + processed + " / " + targets.length);
    for (const entry of targets) {
      entry.input.disabled = true;
      entry.input.placeholder = "Ищу перевод…";
    }
    showProgress();
    updateActions();
    await lookupWordList(targets.map(entry => entry.card.english),
      (word, signal) => lookupWithSignal(word, catalog(), signal),
      (index, card) => {
        const entry = targets[index];
        if (card) {
          entry.card = card;
          entry.input.value = card.translation;
          entry.example.textContent = card.example;
          entry.example.hidden = !card.example;
        }
        entry.input.disabled = false;
        entry.input.placeholder = "Впиши перевод";
        processed++;
        showProgress();
      }, request.signal);
    if (lookup !== request) return;
    lookup = null;
    finishLookup();
  }

  form.addEventListener("submit", event => {
    event.preventDefault();
    const words = parseWordList(input.value);
    status("list-input-status", words.length ? "" : "Вставь хотя бы одно английское слово или фразу.");
    if (!words.length || lookup || saving) return;
    const previous = new Map(entries.map(entry => [entry.card.english, entry]));
    entries = words.map(word => previous.get(word) ?? makeEntry(word));
    list.replaceChildren(...entries.map(entry => entry.row));
    form.hidden = true;
    review.hidden = false;
    get("list-lookup-heading").focus({ preventScroll: true });
    search(entries.filter(entry => !translated(entry)));
  });

  edit.addEventListener("click", () => {
    review.hidden = true;
    form.hidden = false;
    input.focus();
  });
  retry.addEventListener("click", () => search(entries.filter(entry => !translated(entry))));
  stop.addEventListener("click", () => {
    lookup?.abort();
    lookup = null;
    finishLookup();
    edit.focus({ preventScroll: true });
  });
  list.addEventListener("input", updateActions);

  saveButton.addEventListener("click", async () => {
    const ready = entries.filter(translated);
    if (!ready.length || lookup || saving) return;
    const request = {};
    saving = request;
    for (const entry of entries) entry.input.disabled = true;
    status("list-lookup-status", "Сохраняю карточки…");
    updateActions();
    try {
      const added = await save(ready.map(entry => ({ ...entry.card, translation: entry.input.value.trim() })));
      if (saving !== request) return;
      entries = entries.filter(entry => !translated(entry));
      for (const entry of ready) entry.row.remove();
      input.value = entries.map(entry => entry.card.english).join("\n");
      const skipped = ready.length - added;
      const message = !added ? "Эти карточки уже в «Моих словах»."
        : "Сохранено " + cardCount(added) + "." + (skipped ? " Повторы пропущены (" + skipped + ")." : "");
      if (!entries.length) onSaved(message);
      else status("list-lookup-status", message + " Без перевода осталось " + cardCount(entries.length) + ".");
    } catch {
      if (saving === request) status("list-lookup-status", "Не удалось сохранить список. Попробуй ещё раз.");
    } finally {
      if (saving === request) {
        saving = null;
        for (const entry of entries) entry.input.disabled = false;
        updateActions();
      }
    }
  });

  return { reset };
}
