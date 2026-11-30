import { firebaseConfig } from "./firebase-config.js";
import { connectCloud } from "./cloud.js?v=2";
import { isNicknameAccount } from "./nickname.js";
import {
  cardsAsTsv, choiceOptions, combineCards, identifyCards, isDue, isMastered,
  matchesEnglish, nextReview, parseCards, shuffle,
} from "./study.js";

const get = (id) => document.getElementById(id);
const modeButtons = Array.from(document.querySelectorAll("[data-mode]"));
const deckButtons = Array.from(document.querySelectorAll("[data-deck]"));
const authForm = get("auth-form");
const importForm = get("add-words");
const fileInput = get("import-file");
const migrationForm = get("migration-form");
let cloud = null;
let session = null;
let unsubscribe = [];
let shared = [];
let legacySignIn = false;
let sharedError = "";

function showStatus(id, message) {
  const element = get(id);
  element.textContent = message;
  element.hidden = !message;
}

function allCards(active) {
  return combineCards(shared, active.personal);
}

function deckCards(active, kind) {
  if (kind === "mine") return active.personal;
  const cards = allCards(active);
  if (kind === "due") return cards.filter(({ id }) => isDue(active.reviews.get(id)));
  if (kind === "difficult") return cards.filter(({ id }) => active.reviews.get(id)?.rating === "again");
  if (kind === "mastered") return cards.filter(({ id }) => isMastered(active.reviews.get(id)));
  return cards;
}

function startRound(mix = false) {
  if (!session) return;
  const { mode, deck, ready } = session;
  const cards = ready ? deckCards(session, deck) : [];
  session.round = {
    cards: mix || mode !== "cards" || deck === "mastered" ? shuffle(cards) : cards.slice(),
    index: 0,
    revealed: false,
    score: 0,
    response: null,
    options: null,
  };
  get("typed-answer").value = "";
  render();
}

function render() {
  get("account").hidden = !session;
  get("sign-in-panel").hidden = Boolean(session);
  get("progress-container").hidden = !session;
  get("study").hidden = !session;
  get("manage-words").hidden = !session?.ready;
  const legacyAccount = session?.account && !isNicknameAccount(session.account);
  get("legacy-migration").hidden = !legacyAccount;
  if (!session) return;

  const { account, mode, deck, ready, round, saving, migrating, importing } = session;
  get("study").inert = migrating;
  get("manage-words").inert = migrating;
  get("sign-out").disabled = migrating;
  get("migration-submit").disabled = !ready || saving || migrating || importing;
  const card = round.cards[round.index];
  const candidates = allCards(session);
  const mastered = candidates.filter(({ id }) => isMastered(session.reviews.get(id))).length;
  const due = deckCards(session, "due").length;
  get("account-name").textContent = account ? account.displayName || "Мой профиль" : "Демо";
  get("progress").max = Math.max(candidates.length, 1);
  get("progress").value = mastered;
  get("progress-label").textContent = "На сегодня " + due + "  ·  Выучено " + mastered + " из " + candidates.length;
  get("export-words").disabled = session.personal.length === 0;
  for (const button of modeButtons) button.setAttribute("aria-pressed", String(mode === button.dataset.mode));
  for (const button of deckButtons) button.setAttribute("aria-pressed", String(deck === button.dataset.deck));
  get("shuffle").disabled = !ready || round.cards.length < 2;
  get("speak").hidden = !card || (mode !== "cards" && !round.response) || !("speechSynthesis" in window);
  get("card").hidden = !card || mode !== "cards";
  get("controls").hidden = !card || mode !== "cards";
  get("quiz").hidden = !card || mode === "cards";
  get("empty").hidden = Boolean(card);
  showStatus("deck-status", sharedError);

  if (!card) {
    renderEmpty();
  } else if (mode === "cards") {
    get("position").textContent = (round.index + 1) + " / " + round.cards.length;
    get("term").textContent = card.english;
    get("translation").textContent = card.translation;
    get("example").textContent = card.example;
    get("example").hidden = !card.example;
    get("answer").hidden = !round.revealed;
    get("card-action").textContent = round.revealed ? "Скрыть перевод" : "Показать перевод";
    get("card").setAttribute("aria-expanded", String(round.revealed));
    get("previous").disabled = round.cards.length < 2 || saving;
    get("next").disabled = round.cards.length < 2 || saving;
    get("again").disabled = !round.revealed || saving;
    get("known").disabled = !round.revealed || saving;
  } else {
    renderQuiz(card, candidates);
  }
}

function renderEmpty() {
  const { mode, deck, ready, round } = session;
  const labels = {
    due: ["На сегодня всё", "Новые и просроченные карточки появятся здесь."],
    all: ["Карточек пока нет", "Добавь свои слова, чтобы начать повторять."],
    mine: ["Твой список пока пуст", "Добавь слова из Quizlet или загрузи файл со словами."],
    difficult: ["Сложных слов пока нет", "Сюда попадают слова с отметкой «Ещё раз» и ошибки в тестах."],
    mastered: ["Выученных слов пока нет", "Слово появится здесь после трёх успешных повторений."],
  };
  const finishedQuiz = mode !== "cards" && round.cards.length > 0;
  let [title, description] = labels[deck];
  if (!ready) {
    title = "Загружаю данные профиля";
    description = "";
  } else if (finishedQuiz) {
    title = "Тест завершён";
    description = "Верно " + round.score + " из " + round.cards.length;
  }
  get("empty-title").textContent = title;
  get("empty-description").textContent = description;
  get("back-to-all").hidden = !ready || (!finishedQuiz && deck === "all");
  get("back-to-all").textContent = finishedQuiz ? "Ещё один тест" : "Все слова";
}

function renderQuiz(card, candidates) {
  const { mode, round, saving } = session;
  const response = round.response;
  round.options ??= choiceOptions(card, candidates);
  const useTyping = mode === "typing" || round.options.length < 2;
  const prompt = get("question");
  prompt.textContent = useTyping ? card.translation : card.english;
  prompt.lang = useTyping ? "ru" : "en-GB";
  get("quiz-direction").textContent = useTyping ? "Вспомни английское слово" : "Выбери перевод";
  get("quiz-position").textContent = (round.index + 1) + " / " + round.cards.length;
  get("choices").hidden = useTyping;
  get("typing-form").hidden = !useTyping;
  get("typed-answer").disabled = Boolean(response) || saving;
  get("check-answer").disabled = Boolean(response) || saving;
  const choices = get("choices");
  if (!useTyping) {
    choices.replaceChildren(...round.options.map((option) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "control choice";
      button.textContent = option;
      button.disabled = Boolean(response) || saving;
      if (response && option === card.translation) button.classList.add("correct");
      if (response && !response.correct && option === response.selected) button.classList.add("incorrect");
      button.addEventListener("click", () => grade(option === card.translation, option));
      return button;
    }));
  }
  get("quiz-result").hidden = !response;
  get("next-question").hidden = !response;
  if (response) {
    const correctAnswer = useTyping ? card.english : card.translation;
    get("answer-feedback").textContent = response.correct ? "Верно" : "Правильный ответ — " + correctAnswer;
    get("quiz-example").textContent = card.example;
    get("next-question").textContent = round.index + 1 < round.cards.length ? "Следующий вопрос" : "Результат";
  }
}

function activate(account, demo = false) {
  for (const stop of unsubscribe) stop();
  unsubscribe = [];
  get("import-words").value = "";
  fileInput.value = "";
  fileInput.disabled = false;
  importForm.querySelector('button[type="submit"]').disabled = false;
  migrationForm.reset();
  get("legacy-migration").open = false;
  get("migration-nickname").value = account?.displayName ?? "";
  showStatus("import-status", "");
  showStatus("migration-status", "");
  showStatus("sync-status", demo ? "Демо. Слова и результаты действуют до выхода из демо." : "");

  if (!account && !demo) {
    session = null;
    get("password").value = "";
    setLegacyMode(false);
    render();
    return;
  }

  const active = {
    account, personal: [], reviews: new Map(), mode: "cards",
    deck: "due", ready: demo, saving: false, importing: false, migrating: false,
  };
  session = active;
  startRound();
  if (!account) return;

  let receivedCards = false;
  let receivedReviews = false;
  function readyWhenLoaded() {
    if (!active.ready && receivedCards && receivedReviews) {
      active.ready = true;
      startRound();
    } else {
      render();
    }
  }
  function loadError() {
    if (session === active) showStatus("sync-status", "Не удалось загрузить данные профиля. Обнови страницу, чтобы повторить.");
  }
  unsubscribe = [
    cloud.watchCards(account.uid, (cards) => {
      if (session !== active) return;
      const openedEmptyDeck = active.ready && active.round.cards.length === 0;
      active.personal = cards;
      receivedCards = true;
      if (openedEmptyDeck && active.mode === "cards") startRound();
      readyWhenLoaded();
    }, loadError),
    cloud.watchReviews(account.uid, (reviews) => {
      if (session !== active) return;
      active.reviews = reviews;
      receivedReviews = true;
      readyWhenLoaded();
    }, loadError),
  ];
}

function moveCard(delta) {
  if (!session || session.saving) return;
  const { round } = session;
  const count = round.cards.length;
  if (!count) return;
  round.index = (round.index + delta + count) % count;
  round.revealed = false;
  render();
}

async function grade(correct, selected = "") {
  const active = session;
  if (!active || active.saving) return;
  const { account, mode, deck, round } = active;
  const card = round.cards[round.index];
  if (!card || (mode === "cards" ? !round.revealed : round.response)) return;
  active.saving = true;
  if (account) showStatus("sync-status", "Сохраняю повторение…");
  render();

  try {
    const review = account
      ? await cloud.saveReview(account.uid, card, correct)
      : nextReview(active.reviews.get(card.id), correct);
    if (session !== active) return;
    active.reviews.set(card.id, review);
    if (account) showStatus("sync-status", "");
    if (active.round !== round) return;

    if (mode === "cards") {
      const remains = deckCards(active, deck).some((item) => item.id === card.id);
      if (!remains) round.cards.splice(round.index, 1);
      const advance = remains ? 1 : 0;
      round.index = round.cards.length ? (round.index + advance) % round.cards.length : 0;
      round.revealed = false;
    } else {
      round.response = { correct, selected };
      if (correct) round.score++;
    }
  } catch {
    if (session === active) showStatus("sync-status", "Отметка не сохранилась. Проверь подключение и повтори.");
  } finally {
    active.saving = false;
    if (session === active) render();
  }
}

function authError(error, legacy = false, fallback = "Сервис входа недоступен. Попробуй ещё раз.") {
  const invalidCredentials = legacy ? "Проверь почту и пароль." : "Проверь ник и пароль.";
  const messages = {
    "app/invalid-nickname": "Введи ник длиной от 1 до 32 символов.",
    "auth/email-already-in-use": "Этот ник уже занят. Если он твой, нажми «Войти».",
    "auth/weak-password": "В пароле должно быть хотя бы шесть символов.",
    "auth/invalid-email": "Проверь адрес почты.",
    "auth/invalid-credential": invalidCredentials,
    "auth/wrong-password": invalidCredentials,
    "auth/user-not-found": invalidCredentials,
    "auth/too-many-requests": "Слишком много попыток. Попробуй позже.",
  };
  return messages[error.code] ?? fallback;
}

async function addWords(text, format) {
  const active = session;
  if (!active?.ready || active.importing) return null;
  active.importing = true;
  const submit = importForm.querySelector('button[type="submit"]');
  submit.disabled = true;
  fileInput.disabled = true;
  showStatus("import-status", "Добавляю слова…");
  render();
  try {
    const parsed = parseCards(text, format);
    const identified = await identifyCards(parsed.cards);
    const knownIds = new Set(active.personal.map(({ id }) => id));
    const additions = identified.filter(({ id }) => {
      if (knownIds.has(id)) return false;
      knownIds.add(id);
      return true;
    });

    if (additions.length && active.account) await cloud.saveCards(active.account.uid, additions);
    active.personal = combineCards(active.personal, additions);
    if (session !== active) return null;

    const messages = ["Добавлено карточек — " + additions.length + "."];
    if (identified.length > additions.length) messages.push("Пропущено дублей — " + (identified.length - additions.length) + ".");
    if (parsed.invalid.length) {
      const rows = parsed.invalid.slice(0, 8).map(({ number }) => number).join(", ");
      messages.push("Проверь строки " + rows + (parsed.invalid.length > 8 ? " и остальные строки с ошибками" : "") + ".");
    }
    showStatus("import-status", messages.join(" "));
    if (additions.length) {
      active.mode = "cards";
      active.deck = "mine";
      startRound();
    }
    return parsed.invalid.map(({ line }) => line).join("\n");
  } catch {
    if (session === active) showStatus("import-status", "Загрузка прервалась. Попробуй добавить список ещё раз.");
    return null;
  } finally {
    active.importing = false;
    if (session === active) {
      submit.disabled = false;
      fileInput.disabled = false;
      render();
    }
  }
}

for (const button of modeButtons) button.addEventListener("click", () => {
  session.mode = button.dataset.mode;
  startRound();
});
for (const button of deckButtons) button.addEventListener("click", () => {
  session.deck = button.dataset.deck;
  startRound();
});
get("shuffle").addEventListener("click", () => startRound(true));
get("speak").addEventListener("click", () => {
  const { round } = session;
  const card = round.cards[round.index];
  if (!card || !("speechSynthesis" in window)) return;
  const speech = new SpeechSynthesisUtterance(card.english);
  speech.lang = "en-GB";
  speech.rate = 0.9;
  const voice = speechSynthesis.getVoices().find((item) => item.lang.toLowerCase() === "en-gb");
  if (voice) speech.voice = voice;
  speechSynthesis.cancel();
  speechSynthesis.speak(speech);
});
get("back-to-all").addEventListener("click", () => {
  if (session.round.cards.length === 0) session.deck = "all";
  startRound();
});
get("card").addEventListener("click", () => {
  if (session.saving) return;
  session.round.revealed = !session.round.revealed;
  render();
});
get("previous").addEventListener("click", () => moveCard(-1));
get("next").addEventListener("click", () => moveCard(1));
get("again").addEventListener("click", () => grade(false));
get("known").addEventListener("click", () => grade(true));
get("typing-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const { round } = session;
  grade(matchesEnglish(get("typed-answer").value, round.cards[round.index].english));
});
get("next-question").addEventListener("click", () => {
  const { round } = session;
  round.index++;
  round.response = null;
  round.options = null;
  get("typed-answer").value = "";
  render();
});

get("demo").addEventListener("click", () => activate(null, true));
get("sign-out").addEventListener("click", async () => {
  try {
    if (session.account) await cloud.signOut();
    else activate(null);
  } catch {
    showStatus("sync-status", "Не удалось выйти. Попробуй ещё раз.");
  }
});
function setLegacyMode(enabled) {
  legacySignIn = enabled;
  get("nickname-field").hidden = enabled;
  get("nickname").disabled = enabled;
  get("legacy-email-field").hidden = !enabled;
  get("email").disabled = !enabled;
  get("register-profile").hidden = enabled;
  get("reset-password").hidden = !enabled;
  get("legacy-toggle").textContent = enabled ? "Вернуться ко входу по нику" : "Войти в старый профиль";
  get("password").value = "";
  showStatus("auth-status", "");
}

get("legacy-toggle").addEventListener("click", () => {
  setLegacyMode(!legacySignIn);
  get(legacySignIn ? "email" : "nickname").focus();
});
authForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const nickname = get("nickname").value;
  const password = get("password").value;
  const buttons = authForm.querySelectorAll("button");
  for (const button of buttons) button.disabled = true;
  showStatus("auth-status", "");
  try {
    if (legacySignIn) {
      await cloud.signIn(get("email").value.trim(), password);
    } else if (event.submitter?.id === "register-profile") {
      const account = await cloud.registerNickname(nickname, password);
      if (session?.account?.uid === account.uid) {
        session.account = account;
        render();
      }
    } else {
      await cloud.signInNickname(nickname, password);
    }
    get("password").value = "";
  } catch (error) {
    showStatus("auth-status", authError(error, legacySignIn));
  } finally {
    for (const button of buttons) button.disabled = false;
  }
});
get("reset-password").addEventListener("click", async () => {
  const email = get("email");
  if (!email.reportValidity()) return;
  try {
    await cloud.resetPassword(email.value.trim());
    showStatus("auth-status", "Если профиль существует, письмо для сброса пароля придёт на эту почту.");
  } catch (error) {
    showStatus("auth-status", authError(error, true));
  }
});

migrationForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const active = session;
  if (!active?.ready || !active.account || isNicknameAccount(active.account)) return;
  if (active.saving || active.importing || active.migrating) return;
  active.migrating = true;
  render();
  showStatus("migration-status", "Переношу карточки и прогресс…");

  const nickname = get("migration-nickname").value;
  const password = get("migration-password").value;
  try {
    await cloud.migrateLegacy(active.account.uid, nickname, password);
  } catch (error) {
    if (session === active) {
      const message = authError(error, false, "Перенос прервался. Попробуй ещё раз с тем же ником и паролем.");
      showStatus("migration-status", message);
    }
  } finally {
    active.migrating = false;
    if (session === active) render();
  }
});

importForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const input = get("import-words");
  const invalid = await addWords(input.value, "txt");
  if (invalid !== null) input.value = invalid;
});
fileInput.addEventListener("change", async () => {
  const [file] = fileInput.files;
  if (!file) return;
  const active = session;
  const format = file.name.split(".").pop().toLowerCase();
  try {
    if (!["csv", "tsv", "txt"].includes(format)) {
      showStatus("import-status", "Выбери файл CSV, TSV или TXT.");
      return;
    }
    const text = await file.text();
    if (session === active) await addWords(text, format);
  } catch {
    if (session === active) showStatus("import-status", "Файл не удалось прочитать.");
  } finally {
    if (session === active) fileInput.value = "";
  }
});
get("export-words").addEventListener("click", () => {
  const blob = new Blob([cardsAsTsv(session.personal)], { type: "text/tab-separated-values;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "my-words.tsv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

async function loadSharedCards() {
  try {
    const response = await fetch("./cards.tsv");
    if (!response.ok) throw new Error("Cannot load starter cards");
    shared = await identifyCards(parseCards(await response.text(), "tsv").cards);
    if (session?.round.cards.length === 0) startRound();
    else render();
  } catch {
    sharedError = "Общий набор не загрузился. Можно добавить свои карточки.";
    render();
  }
}

async function startAuth() {
  if (!firebaseConfig) {
    showStatus("auth-status", "Общий набор доступен в демо. Для входа и синхронизации нужно подключить Firebase.");
    return;
  }
  showStatus("auth-status", "Подключаю вход в профиль…");
  try {
    cloud = await connectCloud(firebaseConfig);
    cloud.watchAuth((account) => {
      if (account || session?.account) activate(account);
      authForm.hidden = false;
      showStatus("auth-status", "");
    }, () => showStatus("auth-status", "Сервис входа недоступен."));
  } catch {
    showStatus("auth-status", "Сервис входа не загрузился. Обнови страницу, чтобы повторить.");
  }
}

loadSharedCards();
startAuth();
