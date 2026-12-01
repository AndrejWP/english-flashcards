export const get = id => document.getElementById(id);

export function element(tag, className = "", text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function button(text, className, action) {
  const node = element("button", className, text);
  node.type = "button";
  node.addEventListener("click", action);
  return node;
}

export function status(id, message) {
  const node = get(id);
  node.textContent = message;
  node.hidden = !message;
}

export function inputField(label, index, language = "en") {
  const field = element("label", "field", label);
  const input = element("input");
  input.type = "text";
  input.name = "answer-" + index;
  input.lang = language;
  input.required = true;
  input.autocomplete = "off";
  input.spellcheck = false;
  input.setAttribute("autocapitalize", "off");
  field.append(input);
  return field;
}

export function nativeSpeech(text) {
  if (!("speechSynthesis" in window)) return;
  const speech = new SpeechSynthesisUtterance(text);
  speech.lang = "en-GB";
  speech.rate = .9;
  const voice = speechSynthesis.getVoices().find(item => item.lang.toLowerCase() === "en-gb");
  if (voice) speech.voice = voice;
  speechSynthesis.cancel();
  speechSynthesis.speak(speech);
}

function referenceLinks(references) {
  const links = element("div", "sources");
  for (const reference of references ?? []) {
    try {
      const url = new URL(reference.url);
      if (url.protocol !== "https:" || !reference.name) continue;
      const label = [reference.name, reference.license].filter(Boolean).join(" · ");
      const link = element("a", "", label);
      link.href = url.href;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      links.append(link);
    } catch {
      // Older records may not have a usable source URL.
    }
  }
  return links;
}

function exampleText(text) {
  const example = element("p", "example", text);
  example.lang = "en-GB";
  return example;
}

function senseBlock(sense, omitTranslation = false) {
  const item = element("section", "sense");
  if (sense.pos) item.append(element("small", "context", sense.pos));
  if (sense.translation && !omitTranslation) item.append(element("strong", "", sense.translation));
  if (sense.definition) {
    const definition = element("p", "context", sense.definition);
    definition.lang = "en";
    item.append(definition);
  }
  if (sense.example) item.append(exampleText(sense.example));
  return item;
}

export function fillCardDetails(node, card, { primary = true } = {}) {
  node.replaceChildren();
  const { forms, senses, note, references } = card.details ?? {};
  if (primary && card.translation) {
    node.append(element("p", "translation-main", card.translation));
  }
  if (forms?.length === 3) {
    const list = element("ul", "forms");
    const headings = ["V1", "Past Simple", "Past Participle"];
    for (const [index, form] of forms.entries()) {
      const row = element("li");
      const word = element("strong", "", form);
      word.lang = "en-GB";
      row.append(element("small", "", headings[index]), word);
      list.append(row);
    }
    node.append(list);
  }
  if (note) node.append(element("p", "source-note", note));
  if (primary && card.example && !senses?.some(sense => sense.example === card.example)) {
    node.append(exampleText(card.example));
  }
  if (senses?.length) {
    const normalize = value => value?.normalize("NFC").trim().toLocaleLowerCase("ru");
    const firstTranslation = primary && card.translation && normalize(card.translation) === normalize(senses[0].translation);
    const visible = senses.slice(0, 4).map((sense, index) => senseBlock(sense, index === 0 && firstTranslation));
    node.append(...visible.filter(item => item.childElementCount));
    if (senses.length > 4) {
      const more = element("details", "extra-senses");
      more.append(element("summary", "", "Ещё значения · " + (senses.length - 4)));
      more.append(...senses.slice(4).map(sense => senseBlock(sense)));
      node.append(more);
    }
  }
  const links = referenceLinks(references);
  if (links.childElementCount) node.append(links);
}

export function originLabel(card) {
  return card.origin === "personal" ? "Мои слова" : "Каталог";
}
