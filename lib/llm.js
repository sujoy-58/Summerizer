// Thin wrapper around Groq's free, OpenAI-compatible chat API.
const ENDPOINT = "https://api.groq.com/openai/v1/chat/completions";
const MODEL = process.env.GROQ_MODEL || "openai/gpt-oss-120b";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function chat(messages, { temperature = 0.3, max_tokens = 1200 } = {}) {
  if (!process.env.GROQ_API_KEY) {
    throw new Error("GROQ_API_KEY is missing. Add it to .env.local and restart the server.");
  }

  // gpt-oss models "think" before answering; keep that short and leave room for it in the token budget.
  const reasoning = MODEL.startsWith("openai/gpt-oss");
  const body = {
    model: MODEL,
    messages,
    temperature,
    max_tokens: reasoning ? max_tokens + 500 : max_tokens,
    ...(reasoning ? { reasoning_effort: "low" } : {}),
  };

  // The free tier is rate limited per minute, so retry politely on 429.
  for (let attempt = 0; attempt < 5; attempt++) {
    const res = await fetch(ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
      },
      body: JSON.stringify(body),
    });

    if (res.status === 429) {
      const wait = Number(res.headers.get("retry-after")) || 8 + attempt * 6;
      await sleep(Math.min(wait, 30) * 1000);
      continue;
    }
    if (!res.ok) {
      const body = await res.text();
      throw new Error(`LLM request failed (${res.status}): ${body.slice(0, 300)}`);
    }
    const data = await res.json();
    return data.choices[0].message.content.trim();
  }
  throw new Error("Rate limit reached on the free API. Wait a minute and try again.");
}
