import { formAnswerMatches, searchCards, topics } from "./catalog.js?v=10";
import { choiceOptions, isDue, isMastered, matchesEnglish, shuffle } from "./study.js";
import { button, element, fillCardDetails, get, inputField, nativeSpeech, originLabel, status } from "./ui.js?v=5";

const lessonSize = 12;
const newWordLimit = 6;

export function dailyPlan(cards, reviews, now = Date.now()) {
  const due = [];
  const personal = [];
  const catalogue = [];
  for (const card of cards) {
    const review = reviews.get(card.id);
    if (review) {
      if (isDue(review, now)) due.push(card);
    } else {
      (card.origin === "personal" ? personal : catalogue).push(card);
    }
  }
  due.sort((first, second) => reviews.get(first.id).nextAt - reviews.get(second.id).nextAt);
  const reviewBatch = due.slice(0, lessonSize);
  const newBatch = [...personal, ...catalogue].slice(0, Math.min(newWordLimit, lessonSize - reviewBatch.length));
  return { cards: [...reviewBatch, ...newBatch], dueCount: due.length, newCount: newBatch.length };
}

export function practicePool(cards, reviews, { source, topic, filter, query }, now = Date.now()) {
  const pool = cards.filter(card => {
    if (source !== "all" && card.origin !== source) return false;
    if (topic && card.topic !== topic) return false;
    const review = reviews.get(card.id);
    if (filter === "due") return isDue(review, now);
    if (filter === "difficult") return review?.rating === "again";
    if (filter === "mastered") return isMastered(review);
    return true;
  });
  return query ? searchCards(pool, query) : pool;
}

export function createPractice({ cards, reviews, ready, saveReview }) {
  const source = get("practice-source");
  const topic = get("practice-topic");
  const query = get("practice-query");
  const filter = get("practice-filter");
  const mode = get("practice-mode");
  const typing = get("typing-form");
  const settingsDialog = get("practice-settings");
  const settings = { source: "all", topic: "", filter: "daily", mode: "cards", query: "" };
  let round = null;
  let busy = false;

  topic.append(new Option("Все темы", ""), ...topics.map(item => new Option(item.title, item.id)));

  function roundCards() {
    if (!ready()) return [];
    const pool = practicePool(cards(), reviews(), settings);
    return settings.filter === "daily" ? dailyPlan(pool, reviews()).cards : pool;
  }

  function start(next = {}, mix = false) {
    Object.assign(settings, next);
    const pool = roundCards();
    const ordered = mix || settings.mode !== "cards" || settings.filter === "mastered" ? shuffle(pool) : pool;
    round = {
      cards: ordered, index: 0, reviewed: new Set(), score: 0, revealed: false,
      answer: null, options: null, rendered: null,
    };
    clearErrors();
    render();
  }

  function refresh() {
    if (!round || (!round.cards.length && ready())) start();
    else render();
  }

  function renderEmpty() {
    const completed = Boolean(round.cards.length);
    const descriptions = {
      daily: ["На сегодня всё", "Карточки вернутся, когда подойдёт срок повторения."],
      all: ["В наборе пока пусто", "Выбери другую тему или добавь свои слова."],
      difficult: ["Сложных слов пока нет", "Здесь появятся ошибки и карточки с отметкой «Не знаю»."],
      mastered: ["Выученных слов пока нет", "После трёх успешных плановых повторений слово попадёт сюда."],
    };
    let [title, description] = descriptions[settings.filter];
    if (!ready()) [title, description] = ["Загружаю карточки…", ""];
    else if (completed) {
      title = settings.mode === "cards" ? "Занятие завершено" : "Тест завершён";
      description = settings.mode === "cards"
        ? "Оценено " + round.reviewed.size + " из " + round.cards.length
        : "Верных ответов " + round.score + " из " + round.cards.length;
    }
    get("empty-title").textContent = title;
    get("empty-description").textContent = description;
    get("empty-description").hidden = !description;
    get("round-start").hidden = !ready() || !completed || (settings.filter === "daily" && !roundCards().length);
    get("round-start").textContent = settings.filter === "daily" ? "Следующее занятие" : "Ещё раз";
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
      feedback.replaceChildren(element("strong", "", round.answer.correct ? "Верно" : "Правильный ответ"));
      if (typed && !askForms) {
        const word = element("p", "", card.english);
        word.lang = "en-GB";
        feedback.append(word);
      }
      const context = element("div");
      fillCardDetails(context, card);
      feedback.append(context);
    }
  }

  function render() {
    if (!round) return;
    const card = round.cards[round.index];
    const cardMode = settings.mode === "cards";
    get("open-settings").disabled = !ready() || busy;
    get("practice-progress").hidden = !card;
    get("card").hidden = !card || !cardMode;
    get("review-controls").hidden = !card || !cardMode;
    get("quiz").hidden = !card || cardMode;
    get("empty").hidden = Boolean(card);
    if (!card) {
      renderEmpty();
      return;
    }

    const topicTitle = topics.find(item => item.id === card.topic)?.title;
    get("card-origin").textContent = [originLabel(card), topicTitle].filter(Boolean).join(" · ");
    get("position").textContent = (round.index + 1) + " / " + round.cards.length;
    const progress = get("round-progress");
    progress.max = round.cards.length;
    progress.value = round.index + 1;

    if (!cardMode) {
      renderQuiz(card);
      return;
    }

    get("term").textContent = card.english;
    get("card").dataset.revealed = String(round.revealed);
    get("reveal").hidden = round.revealed;
    get("reveal").setAttribute("aria-expanded", String(round.revealed));
    get("ratings").hidden = !round.revealed;
    get("hide-answer").hidden = !round.revealed;
    const details = get("card-detail");
    details.hidden = !round.revealed;
    if (round.revealed && round.rendered !== card.id) {
      fillCardDetails(details, card);
      round.rendered = card.id;
    }
    get("speak").hidden = !("speechSynthesis" in window);
    get("previous").hidden = round.index === 0;
    get("previous").disabled = get("next").disabled = get("hide-answer").disabled = busy;
    get("again").disabled = get("known").disabled = busy;
  }

  function clearErrors() {
    status("practice-error", "");
    status("quiz-error", "");
  }

  function focusPrompt() {
    if (get("view-practice").hidden) return;
    const id = get("empty").hidden ? (settings.mode === "cards" ? "term" : "question") : "empty-title";
    window.scrollTo(0, 0);
    get(id).focus({ preventScroll: true });
  }

  function move(delta) {
    round.index = Math.max(0, round.index + delta);
    round.revealed = false;
    round.answer = null;
    round.options = null;
    round.rendered = null;
    clearErrors();
    render();
    focusPrompt();
  }

  async function grade(correct, selected = "") {
    const active = round;
    const card = active.cards[active.index];
    const cardMode = settings.mode === "cards";
    if (!card || busy || active.answer || (cardMode && !active.revealed)) return;
    busy = true;
    clearErrors();
    render();
    try {
      await saveReview(card.id, correct);
      if (round !== active) return;
      active.reviewed.add(card.id);
      if (cardMode) move(1);
      else {
        active.answer = { correct, selected };
        if (correct) active.score++;
      }
    } catch {
      if (round === active) status(cardMode ? "practice-error" : "quiz-error", "Ответ не сохранился. Проверь подключение и повтори.");
    } finally {
      busy = false;
      render();
    }
  }

  function showSourceFields() {
    get("practice-topic-field").hidden = source.value !== "catalog";
    get("practice-query-field").hidden = source.value !== "catalog" || !settings.query;
  }

  source.addEventListener("change", showSourceFields);
  get("open-settings").addEventListener("click", () => {
    source.value = settings.source;
    topic.value = settings.topic;
    filter.value = settings.filter;
    mode.value = settings.mode;
    query.value = settings.query;
    showSourceFields();
    settingsDialog.showModal();
  });
  get("close-settings").addEventListener("click", () => settingsDialog.close());
  get("practice-settings-form").addEventListener("submit", event => {
    event.preventDefault();
    const catalog = source.value === "catalog";
    start({
      source: source.value, topic: catalog ? topic.value : "", query: catalog ? query.value.trim() : "",
      filter: filter.value, mode: mode.value,
    }, event.submitter?.id === "shuffle");
    settingsDialog.close();
    focusPrompt();
  });
  get("round-start").addEventListener("click", () => { start(); focusPrompt(); });
  get("reveal").addEventListener("click", () => {
    round.revealed = true;
    render();
    get("card-detail").focus({ preventScroll: true });
  });
  get("hide-answer").addEventListener("click", () => {
    round.revealed = false;
    render();
    get("reveal").focus({ preventScroll: true });
  });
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
