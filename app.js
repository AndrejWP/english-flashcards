import { wireAuth } from "./auth-ui.js?v=6";
import { loadCatalog, searchCards, topics } from "./catalog.js?v=10";
import { createGrammarView } from "./grammar-view.js?v=9";
import { lookupWord } from "./lexicon.js";
import { isNicknameAccount } from "./nickname.js";
import { createPractice, dailyPlan } from "./practice.js?v=10";
import { cardsAsTsv, identifyCards, isDue, isMastered, nextReview, parseCards } from "./study.js";
import { button, element, fillCardDetails, get, nativeSpeech, originLabel, status } from "./ui.js?v=5";
import { wireWordList } from "./word-list.js?v=7";

const pageNames = { today: "Сегодня", catalog: "Каталог", mine: "Мои слова", practice: "Практика", grammar: "Времена" };
const emptyReviews = new Map();
const addDialog = get("add-dialog");
const singleMode = get("add-mode-single");
const listMode = get("add-mode-list");
const detailDialog = get("detail-dialog");
const profile = get("profile");
let page = "today";
let catalog = [];
let catalogReady = false;
let catalogFailed = false;
let feedUpdatedAt = "";
let selectedTopic = "";
let catalogueLimit = 32;
let personalLimit = 32;
let cloud = null;
let session = null;
let unsubscribe = [];
let lookup = null;
let detailCard = null;
let noticeTimeout;

const allCards = () => [...catalog, ...(session?.personal ?? [])];
const reviews = () => session?.reviews ?? emptyReviews;
const catalogLoaded = () => catalogReady || catalogFailed;
const practice = createPractice({
  cards: allCards, reviews, ready: () => session?.ready && !session.migrating && catalogLoaded(), saveReview,
});
const grammar = createGrammarView({ catalogue: () => catalog, reviews, saveReview });
const plurals = new Intl.PluralRules("ru");
const cardCount = count => count + " " + ({ one: "карточка", few: "карточки", many: "карточек" }[plurals.select(count)] ?? "карточки");
const wordList = wireWordList({ catalog: () => catalog, save: saveLookupCards, onSaved: finishLookup, cardCount });
const dateFormat = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long", weekday: "long" });

function navigate(target) {
  if (location.hash === "#" + target) renderPage();
  else location.hash = target;
}

function readPage() {
  const target = location.hash.slice(1);
  page = Object.hasOwn(pageNames, target) ? target : "today";
  profile.open = false;
  renderPage();
  window.scrollTo(0, 0);
}

function showPractice(settings) {
  practice.start({ source: "all", topic: "", filter: "daily", mode: "cards", query: "", ...settings });
  navigate("practice");
}

function renderPage() {
  get("guest").hidden = Boolean(session);
  get("workspace").hidden = !session;
  if (!session) return;
  const showTransfer = session.account && !isNicknameAccount(session.account);
  get("legacy-migration").hidden = !showTransfer;
  get("sign-out").disabled = session.migrating;
  get("migration-submit").disabled = !session.ready || session.migrating || session.writes > 0;
  get("quick-add").disabled = get("mine-add").disabled = !session.ready || session.migrating;
  get("quick-add").hidden = page === "mine";
  const name = session.account?.displayName || (session.account ? "Мой профиль" : "Демо");
  get("account-name").textContent = name;
  get("avatar").textContent = Array.from(name)[0].toLocaleUpperCase("ru");
  get("demo-note").hidden = Boolean(session.account);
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

function renderToday() {
  const cards = allCards();
  const { cards: batch, dueCount, newCount } = dailyPlan(cards, reviews());
  const mastered = cards.filter(card => isMastered(reviews().get(card.id))).length;
  const ready = session.ready && catalogLoaded();
  get("today-date").textContent = dateFormat.format(new Date());
  get("today-mastered").textContent = mastered;
  get("today-count").textContent = ready ? dueCount : "–";
  get("today-new").textContent = ready ? newCount : "–";
  get("today-title").textContent = ready && !batch.length ? "На сегодня всё" : "Занятие на сегодня";
  get("today-instruction").textContent = !ready ? "Загружаю карточки…" : batch.length
    ? cardCount(batch.length) + " в занятии"
    : "Следующие карточки появятся, когда подойдёт срок повторения.";
  get("today-start-label").textContent = !ready || batch.length ? "Начать занятие" : "Открыть каталог";
  get("today-start").disabled = !ready;
  get("today-personal").textContent = session.personal.length ? cardCount(session.personal.length) : "Добавь первую карточку";
}

function topicRow(topic) {
  const cards = catalog.filter(card => card.topic === topic.id);
  const known = cards.filter(card => isMastered(reviews().get(card.id))).length;
  const control = button("", "topic-row", () => {
    selectedTopic = topic.id;
    get("catalog-search").value = "";
    catalogueLimit = 32;
    navigate("catalog");
  });
  const body = element("span");
  body.append(element("strong", "", topic.title), element("span", "topic-description", topic.description));
  const count = element("span", "row-total", known ? known + " / " + cards.length : String(cards.length));
  count.setAttribute("aria-label", known ? "Выучено " + known + " из " + cards.length : cardCount(cards.length));
  const arrow = element("span", "row-arrow", "→");
  arrow.setAttribute("aria-hidden", "true");
  control.append(body, count, arrow);
  return control;
}

function badge(card) {
  const review = reviews().get(card.id);
  const due = Boolean(review && isDue(review));
  const mastered = isMastered(review);
  const description = due ? "К повторению" : mastered ? "Выучено" : review?.rating === "again" ? "Сложное" : review ? "В работе" : "Новое";
  const pill = element("span", "word-status", description);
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
    const panel = element("div", "empty");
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
    ? " · Каталог пополнен " + new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(feedUpdatedAt))
    : "";
  get("catalog-total").textContent = catalogReady ? cardCount(catalog.length) + update : catalogFailed ? "" : "Загружаю каталог…";
  get("catalog-topics").hidden = inSection;
  get("catalog-results").hidden = !inSection;
  if (!inSection) {
    get("catalog-topics").replaceChildren(...(catalogReady ? topics.map(topicRow) : []));
    return;
  }
  get("catalog-topic-title").textContent = topic?.title || (cards.length ? cardCount(cards.length) : "Результаты поиска");
  get("catalog-practice").disabled = !cards.length || !session.ready;
  const waitingForFeed = !query && ["community", "dictionary"].includes(topic?.id);
  renderWords("catalog-list", cards, catalogueLimit,
    waitingForFeed ? "Подборка ещё пополняется" : "Слова не найдены",
    waitingForFeed ? "Пока можно выбрать другую тему." : "Попробуй другое слово или перевод.");
  get("catalog-more").hidden = cards.length <= catalogueLimit;
}

function renderMine() {
  const cards = searchCards(session.personal, get("my-search").value);
  get("mine-total").textContent = session.ready ? cardCount(session.personal.length) : "Загружаю слова…";
  get("mine-tools").hidden = !session.personal.length;
  get("mine-practice").disabled = !session.personal.length || !session.ready;
  get("manage-words").hidden = !session.ready;
  get("manage-words").inert = session.migrating;
  get("export-words").disabled = !session.personal.length;
  if (session.ready) renderWords("my-list", cards, personalLimit, session.personal.length ? "Слова не найдены" : "Здесь будут твои карточки",
    session.personal.length ? "Попробуй другое слово или перевод." : "Введи слово или фразу. Словарь подскажет перевод и примеры.");
  else get("my-list").replaceChildren();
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
  clearSyncNotice();
  profile.open = false;
  if (get("practice-settings").open) get("practice-settings").close();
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
  practice.start({ source: "all", topic: "", filter: "daily", mode: "cards", query: "" });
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
    if (session === active) syncNotice("Не удалось загрузить данные профиля. Обнови страницу.");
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
    if (session === active) syncNotice("Старые отметки каталога загрузятся при следующем входе.");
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
    if (session === active && page !== "practice") syncNotice("Не удалось сохранить ответ. Проверь подключение и повтори.");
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
    if (session !== active) return 0;
    const existing = new Set(active.personal.map(card => card.id));
    const changes = new Map();
    for (const card of entries) {
      if (!existing.has(card.id) || enrich) changes.set(card.id, card);
    }
    if (active.account && changes.size) await cloud.saveCards(active.account.uid, [...changes.values()]);
    if (session !== active) return 0;
    const latest = new Map(active.personal.map(card => [card.id, card]));
    for (const card of changes.values()) latest.set(card.id, { ...card, origin: "personal" });
    active.personal = [...latest.values()];
    renderPage();
    return changes.size;
  } finally {
    active.writes--;
    if (session === active) get("migration-submit").disabled = active.writes > 0 || active.migrating;
  }
}

function openLookup() {
  lookup = null;
  wordList.reset();
  get("lookup-submit").disabled = false;
  get("save-word-submit").disabled = false;
  get("lookup-form").reset();
  get("save-word").reset();
  get("save-word").hidden = true;
  status("lookup-status", "");
  addDialog.showModal();
  setLookupMode(false);
}

function setLookupMode(list) {
  get("lookup-single").hidden = list;
  get("lookup-list").hidden = !list;
  singleMode.setAttribute("aria-pressed", String(!list));
  listMode.setAttribute("aria-pressed", String(list));
  const field = list ? (get("list-lookup-form").hidden ? "list-lookup-heading" : "list-lookup-input") : "lookup-word";
  get(field).focus();
}

async function saveLookupCards(cards, enrich = false) {
  singleMode.disabled = listMode.disabled = true;
  try {
    return await savePersonal(cards, enrich);
  } finally {
    singleMode.disabled = listMode.disabled = false;
  }
}

function finishLookup(message) {
  if (!addDialog.open) return;
  addDialog.close();
  get("my-search").value = "";
  navigate("mine");
  syncNotice(message, true);
}

function clearSyncNotice() {
  clearTimeout(noticeTimeout);
  status("sync-status", "");
}

function syncNotice(text, temporary = false) {
  clearSyncNotice();
  status("sync-status", text);
  if (temporary) noticeTimeout = setTimeout(clearSyncNotice, 3200);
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
  const request = lookup;
  const card = { ...lookup, translation: get("word-translation").value.trim(), example: get("word-example").value.trim() };
  if (!card.translation) return;
  get("save-word-submit").disabled = true;
  try {
    await saveLookupCards([card], true);
    if (lookup === request && addDialog.open) finishLookup("Карточка сохранена в «Моих словах».");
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
    syncNotice("Не удалось скопировать карточку. Попробуй ещё раз.");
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
  if (dailyPlan(allCards(), reviews()).cards.length) showPractice({});
  else navigate("catalog");
});
get("catalog-search").addEventListener("input", () => { catalogueLimit = 32; renderCatalog(); });
get("all-topics").addEventListener("click", () => { selectedTopic = ""; get("catalog-search").value = ""; renderCatalog(); });
get("catalog-more").addEventListener("click", () => { catalogueLimit += 32; renderCatalog(); });
get("catalog-practice").addEventListener("click", () => showPractice({
  source: "catalog", topic: selectedTopic, query: get("catalog-search").value.trim(), filter: "all",
}));
get("my-search").addEventListener("input", () => { personalLimit = 32; renderMine(); });
get("my-more").addEventListener("click", () => { personalLimit += 32; renderMine(); });
get("mine-practice").addEventListener("click", () => showPractice({ source: "personal", filter: "all" }));
get("mine-add").addEventListener("click", openLookup);
get("quick-add").addEventListener("click", openLookup);
singleMode.addEventListener("click", () => setLookupMode(false));
listMode.addEventListener("click", () => setLookupMode(true));
get("close-add").addEventListener("click", () => addDialog.close());
addDialog.addEventListener("close", () => {
  if (addDialog.open) return;
  lookup = null;
  wordList.reset();
});
get("close-detail").addEventListener("click", () => detailDialog.close());
get("detail-speak").addEventListener("click", () => nativeSpeech(detailCard.english));
document.addEventListener("click", event => {
  if (profile.open && !profile.contains(event.target)) profile.open = false;
});
profile.addEventListener("keydown", event => {
  if (event.key === "Escape" && profile.open) {
    profile.open = false;
    profile.querySelector("summary").focus();
  }
});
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
}).catch(() => {
  catalogFailed = true;
  status("catalog-status", "Каталог не загрузился. Обнови страницу, чтобы повторить.");
  renderPage();
});
