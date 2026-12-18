// Split long text into pieces that fit the model's context window.
export function chunkText(text, size = 9000) {
  const words = text.split(" ");
  const chunks = [];
  let current = [];
  let length = 0;

  for (const word of words) {
    if (length + word.length + 1 > size && current.length) {
      chunks.push(current.join(" "));
      current = [];
      length = 0;
    }

    current.push(word);
    length += word.length + 1;
  }

  if (current.length) chunks.push(current.join(" "));
  return chunks;
}

const STOP = new Set(
  "a an the and or but if of to in on at for with is are was were be been it this that these those i you he she we they what which who whom how why when where do does did can could should would about from as by not no so than then there their his her its our your".split(
    " "
  )
);

const tokenize = (value) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((token) => token.length > 2 && !STOP.has(token));

// Lightweight keyword retrieval: pick transcript chunks relevant to a question.
export function retrieve(question, text, k = 4, size = 3000) {
  const chunks = chunkText(text, size);

  if (chunks.length <= k) return chunks;

  const queryTokens = [...new Set(tokenize(question))];
  const documents = chunks.map((chunk) => tokenize(chunk));
  const documentFrequency = {};

  for (const document of documents) {
    for (const token of new Set(document)) {
      documentFrequency[token] = (documentFrequency[token] || 0) + 1;
    }
  }

  const scored = documents.map((document, index) => {
    const termFrequency = {};

    for (const token of document) {
      termFrequency[token] = (termFrequency[token] || 0) + 1;
    }

    let score = 0;

    for (const token of queryTokens) {
      if (termFrequency[token]) {
        score +=
          (1 + Math.log(termFrequency[token])) *
          Math.log(1 + chunks.length / documentFrequency[token]);
      }
    }

    return { index, score };
  });

  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, k)
    .sort((a, b) => a.index - b.index)
    .map((item) => chunks[item.index]);
}
