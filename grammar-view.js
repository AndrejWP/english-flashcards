import { checkBlanks, resolvedSentence } from "./grammar.js";
import { shuffle } from "./study.js";
import { button, element, get, inputField } from "./ui.js";

const groupNames = { Present: "Настоящее", Past: "Прошедшее", Future: "Будущее" };

export function createGrammarView({ reviews, saveReview }) {
  const form = get("grammar-form");
  let groups = [];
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

    root.replaceChildren(...Object.entries(groupNames).map(([group, name]) => {
      const section = element("section");
      section.append(element("h2", "", name));
      const grid = element("div", "tense-grid");
      for (const tense of groups.filter(item => item.group === group)) {
        const complete = tense.exercises.filter(question => reviews().get("grammar:" + question.id)?.rating === "known").length;
        const card = button("", "tense-card", () => begin(tense));
        const heading = element("h3", "", tense.title);
        heading.lang = "en";
        card.append(heading, element("p", "", tense.description),
          element("small", "", complete ? "Решено " + complete + " из " + tense.exercises.length : tense.exercises.length + " заданий"));
        grid.append(card);
      }
      section.append(grid);
      return section;
    }));
  }

  function begin(tense) {
    round = { tense, items: shuffle(tense.exercises), index: 0, correct: 0, result: null };
    get("grammar-catalog").hidden = true;
    get("grammar-test").hidden = false;
    renderQuestion();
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
    get("grammar-next").textContent = exercise ? "Следующее задание" : "Ещё раз";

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
    get("grammar-verb").textContent = "Глагол в скобках · " + exercise.verb;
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

  get("all-tenses").addEventListener("click", showCatalog);
  get("grammar-next").addEventListener("click", () => {
    if (round.index >= round.items.length) begin(round.tense);
    else {
      round.index++;
      round.result = null;
      renderQuestion();
    }
  });

  fetch("./data/grammar.json").then(response => {
    if (!response.ok) throw new Error("Grammar unavailable");
    return response.json();
  }).then(data => { groups = data; refresh(); }).catch(() => { storedError = true; refresh(); });
  return { refresh, reset: showCatalog };
}
