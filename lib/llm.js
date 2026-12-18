// Server-side wrapper for Groq's OpenAI-compatible Chat Completions API.
import "server-only";

const ENDPOINT = "https://api.groq.com/openai/v1/chat/completions";
const MODEL = process.env.GROQ_MODEL || "openai/gpt-oss-120b";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function chat(
  messages,
  { max_tokens = 1200, temperature = 0.3 } = {}
) {
  const apiKey = process.env.GROQ_API_KEY;

  if (!apiKey) {
    throw new Error("GROQ_API_KEY is missing in the server environment.");
  }

  const isGptOss = MODEL.startsWith("openai/gpt-oss");

  const body = {
    model: MODEL,
    messages,
    max_completion_tokens: isGptOss ? max_tokens + 500 : max_tokens,
    ...(isGptOss
      ? { reasoning_effort: "low" }
      : { temperature }),
  };

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const response = await fetch(ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(50_000),
    });

    if (response.status === 429) {
      const retryAfter =
        Number(response.headers.get("retry-after")) || 8 + attempt * 6;
      await sleep(Math.min(retryAfter, 30) * 1000);
      continue;
    }

    if (!response.ok) {
      const errorBody = await response.text();
      throw new Error(
        `Groq chat request failed (${response.status}): ${errorBody.slice(0, 700)}`
      );
    }

    const data = await response.json();
    const content = data?.choices?.[0]?.message?.content;

    if (typeof content !== "string" || !content.trim()) {
      throw new Error("Groq returned an empty response.");
    }

    return content.trim();
  }

  throw new Error("Groq rate limit reached. Please wait and try again.");
}
