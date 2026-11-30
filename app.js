import { wireAuth } from "./auth-ui.js";
import { loadCatalog, searchCards, topics } from "./catalog.js?v=4";
import { createGrammarView } from "./grammar-view.js";
import { lookupWord } from "./lexicon.js";
import { isNicknameAccount } from "./nickname.js";
import { createPractice, practicePool } from "./practice.js";
import { cardsAsTsv, identifyCards, isDue, isMastered, nextReview, parseCards } from "./study.js";
import { button, element, fillCardDetails, get, nativeSpeech, originLabel, status } from "./ui.js";

const pageNames = { today: "Сегодня", catalog: "Каталог", mine: "Мои слова", practice: "Практика", grammar: "Времена" };
const emptyReviews = new Map();
const addDialog = get("add-dialog");
const detailDialog = get("detail-dialog");
let page = "today";
let catalog = [];
let catalogReady = false;
let feedUpdatedAt = "";
let selectedTopic = "";
let catalogueLimit = 32;
let personalLimit = 32;
let cloud = null;
let session = null;
let unsubscribe = [];
let lookup = null;
let detailCard = null;

const allCards = () => [...catalog, ...(session?.personal ?? [])];
const reviews = () => session?.reviews ?? emptyReviews;
const practice = createPractice({ cards: allCards, reviews, ready: () => session?.ready, saveReview });
const grammar = createGrammarView({ reviews, saveReview });
const plurals = new Intl.PluralRules("ru");
const cardCount = count => count + " " + ({ one: "карточка", few: "карточки", many: "карточек" }[plurals.select(count)] ?? "карточки");

function navigate(target) {
  if (location.hash === "#" + target) renderPage();
  else location.hash = target;
}

function readPage() {
  const target = location.hash.slice(1);
  page = Object.hasOwn(pageNames, target) ? target : "today";
  renderPage();
  window.scrollTo(0, 0);
}

function showPractice(settings) {
  practice.start({ source: "all", topic: "", filter: "due", mode: "cards", ...settings });
  navigate("practice");
}

function renderPage() {
  get("guest").hidden = Boolean(session);
  get("workspace").hidden = !session;
  if (!session) return;
  const showTransfer = session.account && !isNicknameAccount(session.account);
  get("legacy-migration").hidden = !showTransfer;
  get("sign-out").disabled = get("mobile-sign-out").disabled = session.migrating;
  get("migration-submit").disabled = !session.ready || session.migrating || session.writes > 0;
  get("quick-add").disabled = get("mine-add").disabled = !session.ready || session.migrating;
  const name = session.account?.displayName || (session.account ? "Мой профиль" : "Демо");
  get("account-name").textContent = name;
  get("avatar").textContent = Array.from(name)[0].toLocaleUpperCase("ru");
  for (const link of document.querySelectorAll("[data-page]")) {
    if (link.dataset.page === page) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  for (const name of Object.keys(pageNames)) {
    const view = get("view-" + name);
    view.hidden = page !== name;
    view.inert = session.migrating;
  }

  if (page === "today") renderToday();
  if (page === "catalog") renderCatalog();
  if (page === "mine") renderMine();
  if (page === "practice") practice.refresh();
  if (page === "grammar") grammar.refresh();
}

function stat(value, label) {
  const node = element("div", "stat");
  node.append(element("strong", "", String(value)), element("span", "", label));
  return node;
}

function renderToday() {
  const cards = allCards();
  const due = practicePool(cards, reviews(), { source: "all", filter: "due" }).length;
  const mastered = cards.filter(card => isMastered(reviews().get(card.id))).length;
  const grammarSolved = [...reviews()].filter(([id, review]) => id.startsWith("grammar:") && review.rating === "known").length;
  get("today-date").textContent = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long", weekday: "long" }).format(new Date());
  get("today-count").textContent = due;
  get("today-instruction").textContent = due
    ? "Начни с новых карточек и слов, у которых подошёл срок повторения."
    : "Очередь на сегодня пройдена. Можно выбрать тему или открыть упражнения.";
  get("today-start").textContent = due ? "Начать повторение" : "Открыть каталог";
  get("today-start").disabled = !session.ready;
  get("today-stats").replaceChildren(stat(mastered, "Выучено слов"), stat(session.personal.length, "Мои карточки"), stat(grammarSolved, "Решено заданий"));
  get("today-topics").replaceChildren(...topics.slice(0, 3).map(topicTile));
}

function topicTile(topic) {
  const cards = catalog.filter(card => card.topic === topic.id);
  const known = cards.filter(card => isMastered(reviews().get(card.id))).length;
  const control = button("", "topic-card", () => {
    selectedTopic = topic.id;
    get("catalog-search").value = "";
    catalogueLimit = 32;
    navigate("catalog");
    if (page === "catalog") renderCatalog();
  });
  const mark = element("span", "topic-mark", topic.mark);
  mark.dataset.color = topic.color;
  mark.setAttribute("aria-hidden", "true");
  let summary = known ? known + " из " + cards.length + " выучено" : cardCount(cards.length);
  if (!cards.length && topic.id === "community") summary = "Пополняется автоматически";
  control.append(mark, element("h3", "", topic.title), element("p", "", topic.description), element("small", "", summary));
  return control;
}

function badge(card) {
  const review = reviews().get(card.id);
  const due = Boolean(review && isDue(review));
  const mastered = isMastered(review);
  const description = mastered && due ? "Выучено · пора повторить" : mastered ? "Выучено" : review?.rating === "again" ? "Сложное" : due ? "К повторению" : review ? "В работе" : "Новое";
  const pill = element("span", "pill", description);
  pill.dataset.state = mastered ? "mastered" : review?.rating === "again" ? "again" : due ? "due" : "";
  return pill;
}

function wordRow(card) {
  const row = button("", "word-row", () => openDetail(card));
  const body = element("span");
  const title = element("strong", "", card.english);
  title.lang = "en-GB";
  const forms = card.details?.forms;
  body.append(title, element("span", "word-translation", forms ? forms.join(" · ") + " — " + card.translation : card.translation));
  const side = element("span", "row-status");
  side.append(badge(card));
  row.append(body, side);
  return row;
}

function renderWords(target, values, limit, emptyTitle, emptyText = "") {
  const root = get(target);
  if (!values.length) {
    const panel = element("div", "panel empty");
    panel.append(element("h3", "", emptyTitle));
    if (emptyText) panel.append(element("p", "", emptyText));
    root.replaceChildren(panel);
    return;
  }
  root.replaceChildren(...values.slice(0, limit).map(wordRow));
}

function renderCatalog() {
  const query = get("catalog-search").value.trim();
  const inSection = Boolean(query || selectedTopic);
  const topic = topics.find(item => item.id === selectedTopic);
  const cards = searchCards(catalog.filter(card => !topic || card.topic === topic.id), query);
  const update = feedUpdatedAt && /^\d{4}-\d{2}-\d{2}$/.test(feedUpdatedAt)
    ? " · Tatoeba обновлён " + new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(feedUpdatedAt))
    : "";
  get("catalog-total").textContent = catalogReady ? cardCount(catalog.length) + update : "Загружаю каталог…";
  get("catalog-topics").hidden = inSection;
  get("catalog-results").hidden = !inSection;
  if (!inSection) {
    get("catalog-topics").replaceChildren(...topics.map(topicTile));
    return;
  }
  get("catalog-topic-title").textContent = topic?.title || "Результаты поиска";
  get("catalog-practice").disabled = !cards.length || !session.ready;
  renderWords("catalog-list", cards, catalogueLimit,
    topic?.id === "community" && !query ? "Первые фразы ещё загружаются" : "Слова не найдены",
    topic?.id === "community" && !query ? "Пока можно открыть разговорные фразы из каталога." : "Попробуй другое слово или перевод.");
  get("catalog-more").hidden = cards.length <= catalogueLimit;
}

function renderMine() {
  const cards = searchCards(session.personal, get("my-search").value);
  get("mine-total").textContent = cardCount(session.personal.length);
  get("mine-practice").disabled = !session.personal.length || !session.ready;
  get("manage-words").hidden = !session.ready;
  get("manage-words").inert = session.migrating;
  get("export-words").disabled = !session.personal.length;
  renderWords("my-list", cards, personalLimit, session.personal.length ? "Слова не найдены" : "Здесь будут твои карточки",
    session.personal.length ? "Попробуй другое слово или перевод." : "Введи английское слово, чтобы найти перевод, значения и примеры.");
  get("my-more").hidden = cards.length <= personalLimit;
}

function openDetail(card) {
  detailCard = card;
  const origin = get("detail-origin");
  origin.textContent = originLabel(card);
  origin.dataset.origin = card.origin;
  get("detail-term").textContent = card.english;
  fillCardDetails(get("detail-body"), card);
  get("detail-speak").hidden = !("speechSynthesis" in window);
  get("copy-word").hidden = card.origin === "personal";
  get("copy-word").disabled = !session.ready || session.migrating;
  get("copy-word").textContent = "В мои слова";
  detailDialog.showModal();
}

function activate(account, connectedCloud, demo = false) {
  for (const stop of unsubscribe) stop();
  unsubscribe = [];
  if (connectedCloud) cloud = connectedCloud;
  get("import-words").value = "";
  get("import-file").value = "";
  get("my-search").value = "";
  get("migration-form").reset();
  get("legacy-migration").open = false;
  get("migration-nickname").value = account?.displayName ?? "";
  status("migration-status", "");
  status("import-status", "");
  status("sync-status", demo ? "Демо · карточки и результаты этой сессии доступны до выхода." : "");
  if (addDialog.open) addDialog.close();
  if (detailDialog.open) detailDialog.close();

  if (!account && !demo) {
    session = null;
    renderPage();
    return;
  }
  const active = { account, personal: [], reviews: new Map(), ready: demo, migrating: false, writes: 0, legacyChecked: false };
  session = active;
  grammar.reset();
  practice.start({ source: "all", topic: "", filter: "due", mode: "cards" });
  readPage();
  if (!account) return;

  let hasCards = false;
  let hasReviews = false;
  function refreshAccount() {
    active.ready = hasCards && hasReviews;
    carryLegacy(active);
    renderPage();
  }
  function loadError() {
    if (session === active) status("sync-status", "Не удалось загрузить данные профиля. Обнови страницу.");
  }
  unsubscribe = [
    cloud.watchCards(account.uid, cards => {
      if (session !== active) return;
      active.personal = cards.map(card => ({ ...card, origin: "personal" }));
      hasCards = true;
      refreshAccount();
    }, loadError),
    cloud.watchReviews(account.uid, marks => {
      if (session !== active) return;
      active.reviews = marks;
      hasReviews = true;
      refreshAccount();
    }, loadError),
  ];
}

function carryLegacy(active) {
  if (!catalogReady || !active?.ready || !active.account || active.legacyChecked) return;
  active.legacyChecked = true;
  const links = catalog.filter(card => card.legacyId && active.reviews.has(card.legacyId) && !active.reviews.has(card.id));
  cloud.carryCatalogReviews(active.account.uid, links).catch(() => {
    if (session === active) status("sync-status", "Старые отметки каталога загрузятся при следующем входе.");
  });
}

async function saveReview(id, correct) {
  const active = session;
  if (!active?.ready || active.migrating) throw new Error("Profile is unavailable");
  active.writes++;
  get("migration-submit").disabled = true;
  try {
    const review = active.account
      ? await cloud.saveReview(active.account.uid, { id }, correct)
      : nextReview(active.reviews.get(id), correct);
    if (session === active) {
      active.reviews.set(id, review);
      if (page !== "practice") renderPage();
    }
  } catch (error) {
    if (session === active) status("sync-status", "Не удалось сохранить ответ. Проверь подключение и повтори.");
    throw error;
  } finally {
    active.writes--;
    if (session === active) get("migration-submit").disabled = active.writes > 0 || active.migrating;
  }
}

async function savePersonal(input, enrich = false) {
  const active = session;
  if (!active?.ready || active.migrating) throw new Error("Profile is unavailable");
  active.writes++;
  get("migration-submit").disabled = true;
  try {
    const entries = await identifyCards(input.map(({ english, translation, example = "", details }) => ({
      english: english.trim(), translation: translation.trim(), example: example.trim(), ...(details ? { details } : {}),
    })));
    const existing = new Map(active.personal.map(card => [card.id, card]));
    const changes = new Map();
    for (const card of entries) {
      if (!existing.has(card.id) || enrich) changes.set(card.id, card);
    }
    if (active.account && changes.size) await cloud.saveCards(active.account.uid, [...changes.values()]);
    if (session !== active) return 0;
    for (const card of changes.values()) existing.set(card.id, { ...card, origin: "personal" });
    active.personal = [...existing.values()];
    renderPage();
    return changes.size;
  } finally {
    active.writes--;
    if (session === active) get("migration-submit").disabled = active.writes > 0 || active.migrating;
  }
}

function openLookup() {
  lookup = null;
  get("lookup-submit").disabled = false;
  get("save-word-submit").disabled = false;
  get("lookup-form").reset();
  get("save-word").reset();
  get("save-word").hidden = true;
  status("lookup-status", "");
  addDialog.showModal();
  get("lookup-word").focus();
}

get("lookup-form").addEventListener("submit", async event => {
  event.preventDefault();
  const term = get("lookup-word").value.trim();
  if (!term) return;
  const request = {};
  lookup = request;
  get("lookup-submit").disabled = true;
  get("save-word").hidden = true;
  status("lookup-status", "Ищу перевод и примеры…");
  try {
    const card = await lookupWord(term, catalog);
    if (lookup !== request || !addDialog.open) return;
    Object.assign(request, card);
    get("word-translation").value = card.translation;
    get("word-example").value = card.example;
    fillCardDetails(get("lookup-senses"), card, { primary: false });
    get("save-word").hidden = false;
    status("lookup-status", card.translation ? "" : "Перевод для этой фразы не найден. Его можно вписать ниже.");
  } catch {
    if (lookup !== request) return;
    lookup = { english: term };
    get("save-word").reset();
    get("lookup-senses").replaceChildren();
    get("save-word").hidden = false;
    status("lookup-status", "Словарь сейчас недоступен. Перевод можно вписать ниже.");
  } finally {
    if (lookup === request || lookup?.english === term) get("lookup-submit").disabled = false;
  }
});

get("save-word").addEventListener("submit", async event => {
  event.preventDefault();
  if (!lookup?.english) return;
  const card = { ...lookup, translation: get("word-translation").value.trim(), example: get("word-example").value.trim() };
  if (!card.translation) return;
  get("save-word-submit").disabled = true;
  try {
    await savePersonal([card], true);
    addDialog.close();
    get("my-search").value = "";
    navigate("mine");
    status("sync-status", "Карточка сохранена в «Моих словах».");
  } catch {
    status("lookup-status", "Не удалось сохранить карточку. Попробуй ещё раз.");
  } finally {
    get("save-word-submit").disabled = false;
  }
});

get("copy-word").addEventListener("click", async () => {
  get("copy-word").disabled = true;
  try {
    const added = await savePersonal([detailCard]);
    get("copy-word").textContent = added ? "Добавлено в мои слова" : "Уже в моих словах";
  } catch {
    get("copy-word").disabled = false;
    status("sync-status", "Не удалось скопировать карточку. Попробуй ещё раз.");
  }
});

async function importWords(text, format) {
  const parsed = parseCards(text, format);
  status("import-status", "Добавляю слова…");
  const added = await savePersonal(parsed.cards);
  const messages = ["Добавлено карточек — " + added + "."];
  if (parsed.cards.length > added) messages.push("Пропущено дублей — " + (parsed.cards.length - added) + ".");
  if (parsed.invalid.length) messages.push("Проверь строки " + parsed.invalid.slice(0, 8).map(item => item.number).join(", ") + ".");
  status("import-status", messages.join(" "));
  return parsed.invalid.map(item => item.line).join("\n");
}

get("add-words").addEventListener("submit", async event => {
  event.preventDefault();
  const input = get("import-words");
  const submit = event.submitter;
  submit.disabled = true;
  try { input.value = await importWords(input.value, "txt"); }
  catch { status("import-status", "Загрузка прервалась. Попробуй добавить список ещё раз."); }
  finally { submit.disabled = false; }
});
get("import-file").addEventListener("change", async event => {
  const input = event.target;
  const [file] = input.files;
  if (!file) return;
  const format = file.name.split(".").pop().toLowerCase();
  input.disabled = true;
  try {
    if (["csv", "tsv", "txt"].includes(format)) await importWords(await file.text(), format);
    else status("import-status", "Выбери файл CSV, TSV или TXT.");
  } catch {
    status("import-status", "Файл не удалось прочитать или сохранить.");
  } finally {
    input.value = "";
    input.disabled = false;
  }
});
get("export-words").addEventListener("click", () => {
  const object = new Blob([cardsAsTsv(session.personal)], { type: "text/tab-separated-values;charset=utf-8" });
  const url = URL.createObjectURL(object);
  const link = element("a");
  link.href = url;
  link.download = "my-words.tsv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

get("today-start").addEventListener("click", () => {
  if (practicePool(allCards(), reviews(), { source: "all", filter: "due" }).length) showPractice({});
  else navigate("catalog");
});
get("catalog-search").addEventListener("input", () => { catalogueLimit = 32; renderCatalog(); });
get("all-topics").addEventListener("click", () => { selectedTopic = ""; get("catalog-search").value = ""; renderCatalog(); });
get("catalog-more").addEventListener("click", () => { catalogueLimit += 32; renderCatalog(); });
get("catalog-practice").addEventListener("click", () => showPractice({ source: "catalog", topic: selectedTopic, filter: "all" }));
get("my-search").addEventListener("input", () => { personalLimit = 32; renderMine(); });
get("my-more").addEventListener("click", () => { personalLimit += 32; renderMine(); });
get("mine-practice").addEventListener("click", () => showPractice({ source: "personal", filter: "all" }));
get("mine-add").addEventListener("click", openLookup);
get("quick-add").addEventListener("click", openLookup);
get("close-add").addEventListener("click", () => addDialog.close());
get("close-detail").addEventListener("click", () => detailDialog.close());
get("detail-speak").addEventListener("click", () => nativeSpeech(detailCard.english));
window.addEventListener("hashchange", readPage);

wireAuth({
  onAccount: (account, connected) => activate(account, connected),
  onDemo: () => activate(null, cloud, true),
  session: () => session,
  render: renderPage,
});
loadCatalog((cards, updatedAt) => {
  catalog = cards;
  catalogReady = true;
  feedUpdatedAt = updatedAt ?? "";
  carryLegacy(session);
  renderPage();
}).catch(() => status("catalog-status", "Каталог не загрузился. Обнови страницу, чтобы повторить."));
