import { checkBlanks, resolvedSentence } from "./grammar.js";
import { tenseRound } from "./grammar-exercises.js";
import { button, element, get, inputField } from "./ui.js?v=5";

export function createGrammarView({ catalogue, reviews, saveReview }) {
  const form = get("grammar-form");
  const groupButtons = Array.from(document.querySelectorAll("[data-tense-group]"));
  const lastRounds = new Map();
  let groups = [];
  let selectedGroup = "Present";
  let round = null;
  let storedError = false;

  function showCatalog() {
    round = null;
    get("grammar-test").hidden = true;
    get("grammar-catalog").hidden = false;
    refresh();
  }

  function refresh() {
    if (round) return;
    const root = get("grammar-groups");
    if (storedError || !groups.length) {
      root.replaceChildren(element("p", "muted", storedError ? "Не удалось загрузить задания. Обнови страницу." : "Загружаю задания…"));
      return;
    }

    root.replaceChildren(...groups.filter(tense => tense.group === selectedGroup).map(tense => {
      const progress = reviews();
      const prefix = "grammar:generated:" + tense.id + ":";
      const authored = tense.exercises.filter(question => progress.get("grammar:" + question.id)?.rating === "known").length;
      const generated = [...progress].filter(([id, mark]) => id.startsWith(prefix) && mark.rating === "known").length;
      const complete = authored + generated;
      const row = button("", "tense-row", () => begin(tense));
      const body = element("span");
      const heading = element("strong", "", tense.title);
      heading.lang = "en";
      body.append(heading, element("span", "muted", tense.description));
      const count = element("span", "row-total", complete ? "Решено " + complete : tense.exercises.length + " заданий");
      const arrow = element("span", "row-arrow", "→");
      arrow.setAttribute("aria-hidden", "true");
      row.append(body, count, arrow);
      return row;
    }));
  }

  function begin(tense) {
    const items = tenseRound(tense, { catalogue: catalogue(), reviews: reviews(), previous: lastRounds.get(tense.id) });
    lastRounds.set(tense.id, items.map(item => item.id));
    round = { tense, items, index: 0, correct: 0, result: null };
    get("grammar-catalog").hidden = true;
    get("grammar-test").hidden = false;
    get("grammar-rule").open = false;
    renderQuestion();
    window.scrollTo(0, 0);
    get("tense-title").focus({ preventScroll: true });
  }

  function renderQuestion() {
    const exercise = round.items[round.index];
    get("tense-title").textContent = round.tense.title;
    get("tense-description").textContent = round.tense.description;
    get("tense-pattern").textContent = round.tense.pattern;
    get("grammar-position").textContent = exercise ? (round.index + 1) + " / " + round.items.length : "";
    form.hidden = !exercise;
    get("grammar-feedback").hidden = Boolean(exercise);
    get("grammar-next").hidden = Boolean(exercise);
    get("grammar-next").textContent = exercise ? "Следующее задание" : "Новый вариант";

    if (!exercise) {
      const feedback = get("grammar-feedback");
      feedback.dataset.correct = String(round.correct === round.items.length);
      feedback.replaceChildren(element("strong", "", "Задания пройдены"),
        element("p", "", "Верных ответов · " + round.correct + " из " + round.items.length));
      return;
    }

    const sentence = get("grammar-sentence");
    sentence.replaceChildren();
    for (const [index, part] of exercise.sentence.split("___").entries()) {
      if (index) sentence.append(element("span", "blank", String(index)));
      sentence.append(document.createTextNode(part));
    }
    get("grammar-verb").replaceChildren(document.createTextNode("Глагол · "));
    const verb = element("span", "", exercise.verb);
    verb.lang = "en";
    get("grammar-verb").append(verb);
    get("grammar-fields").replaceChildren(...exercise.answers.map((_, index) =>
      inputField(exercise.answers.length > 1 ? "Пропуск " + (index + 1) : "Форма глагола", index)));
    get("grammar-check").hidden = false;
  }

  form.addEventListener("submit", event => {
    event.preventDefault();
    if (!round || round.result) return;
    const active = round;
    const exercise = active.items[active.index];
    const fields = [...form.querySelectorAll("input")];
    const results = checkBlanks(fields.map(field => field.value), exercise.answers);
    const correct = results.every(Boolean);
    active.result = results;
    if (correct) active.correct++;
    fields.forEach((field, index) => {
      field.readOnly = true;
      field.setAttribute("aria-invalid", String(!results[index]));
    });
    const feedback = get("grammar-feedback");
    feedback.dataset.correct = String(correct);
    feedback.replaceChildren(element("strong", "", correct ? "Верно" : "Правильная форма"),
      element("p", "", resolvedSentence(exercise.sentence, exercise.answers)),
      element("p", "", exercise.explanation));
    feedback.hidden = false;
    get("grammar-check").hidden = true;
    get("grammar-next").hidden = false;
    get("grammar-next").textContent = active.index + 1 < active.items.length ? "Следующее задание" : "Посмотреть результат";
    saveReview("grammar:" + exercise.id, correct).catch(() => {});
  });

  for (const control of groupButtons) control.addEventListener("click", () => {
    selectedGroup = control.dataset.tenseGroup;
    for (const item of groupButtons) item.setAttribute("aria-pressed", String(item === control));
    refresh();
  });
  get("all-tenses").addEventListener("click", () => {
    showCatalog();
    window.scrollTo(0, 0);
    groupButtons.find(item => item.dataset.tenseGroup === selectedGroup).focus({ preventScroll: true });
  });
  get("grammar-next").addEventListener("click", () => {
    if (round.index >= round.items.length) begin(round.tense);
    else {
      round.index++;
      round.result = null;
      renderQuestion();
      window.scrollTo(0, 0);
      get("tense-title").focus({ preventScroll: true });
    }
  });

  fetch("./data/grammar.json").then(response => {
    if (!response.ok) throw new Error("Grammar unavailable");
    return response.json();
  }).then(data => { groups = data; refresh(); }).catch(() => { storedError = true; refresh(); });
  return {
    refresh,
    reset() {
      lastRounds.clear();
      showCatalog();
    },
  };
}
