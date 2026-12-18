// Split long text into pieces that fit the model's context window.
export function chunkText(text, size = 9000) {
  const words = text.split(" ");
  const chunks = [];
  let current = [];
  let length = 0;
  for (const w of words) {
    if (length + w.length + 1 > size && current.length) {
      chunks.push(current.join(" "));
      current = [];
      length = 0;
    }
    current.push(w);
    length += w.length + 1;
  }
  if (current.length) chunks.push(current.join(" "));
  return chunks;
}

const STOP = new Set(
  "a an the and or but if of to in on at for with is are was were be been it this that these those i you he she we they what which who whom how why when where do does did can could should would about from as by not no so than then there their his her its our your".split(" ")
);

const tokenize = (s) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 2 && !STOP.has(t));

// Lightweight keyword retrieval (TF-IDF style): pick the chunks most relevant to the question.
export function retrieve(question, text, k = 4, size = 3000) {
  const chunks = chunkText(text, size);
  if (chunks.length <= k) return chunks;

  const qTokens = [...new Set(tokenize(question))];
  const docs = chunks.map((c) => tokenize(c));
  const df = {};
  for (const d of docs) for (const t of new Set(d)) df[t] = (df[t] || 0) + 1;

  const scored = docs.map((d, i) => {
    const tf = {};
    for (const t of d) tf[t] = (tf[t] || 0) + 1;
    let score = 0;
    for (const q of qTokens) {
      if (tf[q]) score += (1 + Math.log(tf[q])) * Math.log(1 + chunks.length / df[q]);
    }
    return { i, score };
  });

  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, k)
    .sort((a, b) => a.i - b.i) // keep video order
    .map((s) => chunks[s.i]);
}
