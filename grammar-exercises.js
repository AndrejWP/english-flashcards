import { shuffle } from "./study.js";

const subjects = [
  { text: "I", presentBe: "am", pastBe: "was" },
  { text: "you", presentBe: "are", pastBe: "were" },
  { text: "Maya", presentBe: "is", pastBe: "was", thirdPerson: true },
  { text: "Ben", presentBe: "is", pastBe: "was", thirdPerson: true },
  { text: "we", presentBe: "are", pastBe: "were" },
  { text: "they", presentBe: "are", pastBe: "were" },
  { text: "the students", presentBe: "are", pastBe: "were" },
];

const frames = [
  { verb: "write", irregular: true, objects: ["a report", "a letter", "an article"] },
  { verb: "read", irregular: true, objects: ["a novel", "a long email", "a magazine"] },
  { verb: "draw", irregular: true, objects: ["a map", "a portrait", "a diagram"] },
  { verb: "build", irregular: true, objects: ["a website", "a model boat", "a shed"] },
  { verb: "make", irregular: true, objects: ["a model", "a short film", "a set of flashcards"] },
  { verb: "check", objects: ["the figures", "the documents", "the inventory"] },
  { verb: "review", objects: ["the notes", "the schedule", "the application"] },
  { verb: "clean", objects: ["the classroom", "the kitchen", "the office"] },
  { verb: "prepare", objects: ["a presentation", "the slides", "a lesson"] },
  { verb: "paint", objects: ["the fence", "the walls", "a sign"] },
  { verb: "organise", objects: ["the files", "a workshop", "a small party"] },
  { verb: "record", objects: ["a podcast episode", "a tutorial", "an interview"] },
  { verb: "design", objects: ["a poster", "a logo", "a website"] },
];

const have = subject => subject.thirdPerson ? "has" : "have";
const rules = {
  "present-simple": {
    form: (subject, word) => subject.thirdPerson ? ["does", word.base, word.base + "s"] : ["do", word.base, word.base],
    contexts: ["every week", "on weekdays", "twice a month"],
    explanation: "Здесь речь о привычке. В утверждении с he, she или it добавляем -s. В вопросе используем do или does и начальную форму.",
  },
  "present-continuous": {
    form: (subject, word) => [subject.presentBe, word.ing],
    contexts: ["right now", "at the moment", "today"],
    explanation: "Действие происходит сейчас или в текущий период. Нужна форма am, is или are и глагол с -ing.",
  },
  "present-perfect": {
    form: (subject, word) => [have(subject), word.participle],
    contexts: ["already", "so far this week", "in the last few days"],
    explanation: "Результат важен сейчас или период ещё продолжается. Используем have или has и третью форму глагола.",
  },
  "present-perfect-continuous": {
    form: (subject, word) => [have(subject), "been " + word.ing],
    contexts: ["for the last twenty minutes", "since breakfast", "since early this morning"],
    explanation: "Действие началось раньше и продолжается до настоящего. Используем have или has + been + глагол с -ing.",
  },
  "past-simple": {
    form: (_subject, word) => ["did", word.base, word.past],
    contexts: ["yesterday", "last Friday", "two days ago"],
    explanation: "Действие относится к закончившемуся периоду. В утверждении нужна вторая форма, в вопросе используется did и начальная форма.",
  },
  "past-continuous": {
    form: (subject, word) => [subject.pastBe, word.ing],
    contexts: ["when you called", "at eight yesterday evening", "when the power went out"],
    explanation: "Действие уже шло в указанный момент прошлого. Нужна форма was или were и глагол с -ing.",
  },
  "past-perfect": {
    form: (_subject, word) => ["had", word.participle],
    contexts: ["before the meeting began", "by the time the lights went out", "before the guests arrived"],
    explanation: "Действие закончилось раньше другого события в прошлом. Используем had и третью форму глагола.",
  },
  "past-perfect-continuous": {
    form: (_subject, word) => ["had", "been " + word.ing],
    contexts: ["for half an hour when the power went out", "for an hour by the time the meeting began", "for two hours before the guests arrived"],
    explanation: "Важна длительность действия до другого момента в прошлом. Используем had + been + глагол с -ing.",
  },
  "future-simple": {
    form: (_subject, word) => ["will", word.base],
    contexts: ["tomorrow", "next week", "later this evening"],
    explanation: "Действие произойдёт в будущем. Используем will и начальную форму глагола.",
  },
  "future-continuous": {
    form: (_subject, word) => ["will", "be " + word.ing],
    contexts: ["this time tomorrow", "at noon tomorrow", "at eight tomorrow evening"],
    explanation: "Действие будет идти в указанный момент будущего. Используем will + be + глагол с -ing.",
  },
  "future-perfect": {
    form: (_subject, word) => ["will", "have " + word.participle],
    contexts: ["by noon tomorrow", "by the end of next week", "by the time the meeting starts"],
    explanation: "Действие завершится к указанному моменту в будущем. Используем will + have и третью форму глагола.",
  },
  "future-perfect-continuous": {
    form: (_subject, word) => ["will", "have been " + word.ing],
    contexts: ["for two hours by noon tomorrow", "for an hour by the time the meeting starts", "for half an hour by eight tomorrow evening"],
    explanation: "Важна длительность действия к моменту в будущем. Используем will + have + been + глагол с -ing.",
  },
};

function wordForms(base, irregularForms) {
  const regularPast = base + (base.endsWith("e") ? "d" : "ed");
  return {
    base,
    past: irregularForms?.[1] ?? regularPast,
    participle: irregularForms?.[2] ?? regularPast,
    ing: base.replace(/e$/, "") + "ing",
  };
}

function capitalize(text) {
  return text[0].toUpperCase() + text.slice(1);
}

export function generatedQuestions(tenseId, catalogue) {
  const rule = rules[tenseId];
  if (!rule) return [];
  const irregular = new Map(
    catalogue.filter(card => card.details?.forms?.length === 3).map(card => [card.details.forms[0], card.details.forms]),
  );
  const questions = [];
  for (const frame of frames) {
    const forms = irregular.get(frame.verb);
    if (frame.irregular && !forms) continue;
    const word = wordForms(frame.verb, forms);
    for (const subject of subjects) {
      const [auxiliary, predicate, plain = auxiliary + " " + predicate] = rule.form(subject, word);
      for (const object of frame.objects) {
        for (const context of rule.contexts) {
          const key = ["generated", tenseId, word.base, subject.text, object, context].join(":").replaceAll(" ", "-");
          questions.push({
            id: key + ":statement", verb: word.base, sentence: capitalize(subject.text) + " ___ " + object + " " + context + ".",
            answers: [[plain]], explanation: rule.explanation,
          }, {
            id: key + ":question", verb: word.base, sentence: "___ " + subject.text + " ___ " + object + " " + context + "?",
            answers: [[capitalize(auxiliary)], [predicate]], explanation: rule.explanation,
          });
        }
      }
    }
  }
  return questions;
}

export function tenseRound(tense, { catalogue = [], reviews = new Map(), previous = [], random = Math.random } = {}) {
  const previousIds = new Set(previous);
  const priority = question => Number(reviews.has("grammar:" + question.id)) + 2 * Number(previousIds.has(question.id));
  const order = questions => shuffle(questions, random).sort((first, second) => priority(first) - priority(second));
  const generated = order(generatedQuestions(tense.id, catalogue));
  if (!generated.length) return order(tense.exercises);

  const questions = order(tense.exercises).slice(0, 2);
  const verbs = new Set();
  for (const blanks of [1, 2]) {
    let count = 0;
    for (const item of generated) {
      if (item.answers.length !== blanks || verbs.has(item.verb)) continue;
      questions.push(item);
      verbs.add(item.verb);
      if (++count === 2) break;
    }
  }
  return shuffle(questions, random);
}
