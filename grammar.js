export function normalizeAnswer(text) {
  return text.normalize("NFKC").trim().toLowerCase().replace(/[‘’]/g, "'")
    .replace(/[.!?]+$/, "").replace(/\s+/g, " ");
}

export function checkBlanks(values, accepted) {
  return accepted.map((options, index) =>
    options.some(option => normalizeAnswer(option) === normalizeAnswer(values[index] ?? "")));
}

export function resolvedSentence(sentence, answers) {
  let index = 0;
  return sentence.replaceAll("___", () => answers[index++][0]);
}
