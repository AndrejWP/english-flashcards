import { formAnswerMatches, topics } from "./catalog.js";
import { choiceOptions, isDue, isMastered, matchesEnglish, shuffle } from "./study.js";
import { button, element, fillCardDetails, get, inputField, nativeSpeech, originLabel } from "./ui.js";

export function practicePool(cards, reviews, { source, topic, filter }, now = Date.now()) {
  return cards.filter(card => {
    if (source !== "all" && card.origin !== source) return false;
    if (topic && card.topic !== topic) return false;
    const review = reviews.get(card.id);
    if (filter === "due") return isDue(review, now);
    if (filter === "difficult") return review?.rating === "again";
    if (filter === "mastered") return isMastered(review);
    return true;
  });
}

export function createPractice({ cards, reviews, ready, saveReview }) {
  const source = get("practice-source");
  const topic = get("practice-topic");
  const filter = get("practice-filter");
  const typing = get("typing-form");
  const modeButtons = Array.from(document.querySelectorAll("[data-mode]"));
  const settings = { source: "all", topic: "", filter: "due", mode: "cards" };
  let round = null;
  let busy = false;

  topic.append(new Option("Все темы", ""), ...topics.map(item => new Option(item.title, item.id)));

  function start(next = {}, mix = false) {
    Object.assign(settings, next);
    if (settings.source !== "catalog") settings.topic = "";
    source.value = settings.source;
    topic.value = settings.topic;
    filter.value = settings.filter;
    get("practice-topic-field").hidden = settings.source !== "catalog";
    const pool = practicePool(cards(), reviews(), settings);
    const ordered = mix || settings.mode !== "cards" || settings.filter === "mastered" ? shuffle(pool) : pool;
    round = { cards: ordered, index: 0, score: 0, revealed: false, answer: null, options: null, rendered: null };
    render();
  }

  function refresh() {
    if (!round || (!round.cards.length && ready())) start();
    else render();
  }

  function renderEmpty() {
    const completed = Boolean(round.cards.length);
    const descriptions = {
      due: ["На сегодня всё", "Новые и просроченные карточки появятся здесь."],
      all: ["В наборе пока пусто", "Выбери другую тему или добавь свои слова."],
      difficult: ["Сложных слов пока нет", "Здесь появятся ошибки и карточки с отметкой «Ещё раз»."],
      mastered: ["Выученных слов пока нет", "После трёх успешных плановых повторений слово попадёт сюда."],
    };
    let [title, description] = descriptions[settings.filter];
    if (!ready()) [title, description] = ["Загружаю карточки", ""];
    else if (completed) {
      title = settings.mode === "cards" ? "Повторение завершено" : "Тест завершён";
      description = settings.mode === "cards" ? "Карточек в серии · " + round.cards.length : "Верных ответов · " + round.score + " из " + round.cards.length;
    }
    get("empty-title").textContent = title;
    get("empty-description").textContent = description;
    get("round-start").hidden = !ready() || !completed;
    get("round-start").textContent = settings.filter === "due" ? "Проверить очередь" : "Повторить";
  }

  function renderQuiz(card) {
    round.options ??= choiceOptions(card, cards());
    const forms = card.details?.forms;
    const typed = settings.mode === "typing" || round.options.length < 2;
    const askForms = typed && forms?.length === 3;
    const prompt = get("question");
    prompt.textContent = askForms || !typed ? card.english : card.translation;
    prompt.lang = askForms || !typed ? "en-GB" : "ru";
    get("quiz-direction").textContent = askForms ? "Впиши вторую и третью формы" : typed ? "Вспомни английское слово" : "Выбери перевод";
    get("quiz-position").textContent = (round.index + 1) + " / " + round.cards.length;

    get("choices").hidden = typed;
    typing.hidden = !typed;
    if (round.rendered !== card.id) {
      round.rendered = card.id;
      get("typing-fields").replaceChildren(...(askForms ? [
        inputField("V2 · Past Simple", 0), inputField("V3 · Past Participle", 1),
      ] : [inputField("Ответ", 0)]));
      get("choices").replaceChildren(...round.options.map(option =>
        button(option, "button", () => grade(option === card.translation, option))));
    }
    for (const input of typing.querySelectorAll("input")) input.disabled = busy || Boolean(round.answer);
    for (const option of get("choices").children) {
      option.disabled = busy || Boolean(round.answer);
      option.classList.toggle("correct", Boolean(round.answer) && option.textContent === card.translation);
      option.classList.toggle("wrong", Boolean(round.answer && !round.answer.correct) && option.textContent === round.answer.selected);
    }
    get("check-answer").hidden = Boolean(round.answer);
    get("check-answer").disabled = busy;
    get("quiz-result").hidden = !round.answer;
    get("next-question").hidden = !round.answer;
    get("next-question").textContent = round.index + 1 < round.cards.length ? "Следующий вопрос" : "Результат";
    if (round.answer) {
      const feedback = get("quiz-result");
      feedback.dataset.correct = String(round.answer.correct);
      feedback.replaceChildren(element("strong", "", round.answer.correct ? "Верно" : "Посмотри правильный ответ"));
      const detail = element("div");
      if (typed && !askForms) detail.append(element("strong", "", card.english));
      const context = element("div");
      fillCardDetails(context, card);
      feedback.append(detail, context);
    }
  }

  function render() {
    if (!round) return;
    const card = round.cards[round.index];
    const cardMode = settings.mode === "cards";
    for (const control of modeButtons) control.setAttribute("aria-pressed", String(control.dataset.mode === settings.mode));
    get("shuffle").disabled = !ready() || round.cards.length < 2 || busy;
    get("practice-description").textContent = (settings.topic ? topics.find(item => item.id === settings.topic)?.title : "") || "Перевод, примеры и интервальное повторение";
    get("card").hidden = !card || !cardMode;
    get("review-controls").hidden = !card || !cardMode;
    get("quiz").hidden = !card || cardMode;
    get("empty").hidden = Boolean(card);
    if (!card) renderEmpty();
    else if (cardMode) {
      get("card-origin").textContent = originLabel(card);
      get("term").textContent = card.english;
      get("position").textContent = (round.index + 1) + " / " + round.cards.length;
      get("reveal").textContent = round.revealed ? "Скрыть перевод" : "Показать перевод";
      get("reveal").setAttribute("aria-expanded", String(round.revealed));
      get("card-detail").hidden = !round.revealed;
      if (round.revealed) fillCardDetails(get("card-detail"), card);
      get("speak").hidden = !("speechSynthesis" in window);
      get("previous").disabled = busy || round.index === 0;
      get("next").disabled = busy;
      get("again").disabled = get("known").disabled = busy || !round.revealed;
    } else renderQuiz(card);
  }

  function move(delta) {
    round.index = Math.max(0, round.index + delta);
    round.revealed = false;
    round.answer = null;
    round.options = null;
    round.rendered = null;
    render();
  }

  async function grade(correct, selected = "") {
    const active = round;
    const card = active.cards[active.index];
    const cardMode = settings.mode === "cards";
    if (!card || busy || active.answer || (cardMode && !active.revealed)) return;
    busy = true;
    render();
    try {
      await saveReview(card.id, correct);
      if (round !== active) return;
      if (cardMode) move(1);
      else {
        active.answer = { correct, selected };
        if (correct) active.score++;
      }
    } catch {
      // The page shows the save error and keeps the current answer available to retry.
    } finally {
      busy = false;
      render();
    }
  }

  for (const control of modeButtons) control.addEventListener("click", () => start({ mode: control.dataset.mode }));
  source.addEventListener("change", () => start({ source: source.value, topic: "" }));
  topic.addEventListener("change", () => start({ topic: topic.value }));
  filter.addEventListener("change", () => start({ filter: filter.value }));
  get("shuffle").addEventListener("click", () => start({}, true));
  get("round-start").addEventListener("click", () => start());
  get("reveal").addEventListener("click", () => { round.revealed = !round.revealed; render(); });
  get("speak").addEventListener("click", () => nativeSpeech(round.cards[round.index].english));
  get("known").addEventListener("click", () => grade(true));
  get("again").addEventListener("click", () => grade(false));
  get("previous").addEventListener("click", () => move(-1));
  get("next").addEventListener("click", () => move(1));
  get("next-question").addEventListener("click", () => move(1));
  typing.addEventListener("submit", event => {
    event.preventDefault();
    const card = round.cards[round.index];
    const answers = [...typing.querySelectorAll("input")].map(input => input.value);
    const forms = card.details?.forms;
    grade(forms?.length === 3
      ? formAnswerMatches(answers[0], forms[1]) && formAnswerMatches(answers[1], forms[2])
      : matchesEnglish(answers[0], card.english));
  });
  return { start, refresh };
}
