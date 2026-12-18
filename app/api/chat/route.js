import { NextResponse } from "next/server";
import { retrieve } from "@/lib/chunk";
import { chat } from "@/lib/llm";

export const maxDuration = 60;

export async function POST(req) {
  try {
    const {
      question,
      title,
      summary,
      transcript,
      history = [],
      outsideKnowledge = true,
    } = await req.json();

    if (!question?.trim()) {
      return NextResponse.json({ error: "Ask a question first." }, { status: 400 });
    }

    // Pull only the transcript passages most relevant to this question.
    const passages = retrieve(question, transcript || "", 4, 3000);

    const rules = outsideKnowledge
      ? `- For what the video says, shows or argues: answer from the summary and excerpts.
- For context beyond the video (why a speech is famous, who a person is, the historical background, what happened afterwards, how it is seen today): use your own general knowledge. The video does not need to mention it.
- Work out what the video is about from its title, summary and excerpts. If you can't tell what it is, say so instead of guessing.
- Start every paragraph with either "From the video:" (based on the transcript) or "Background:" (from your general knowledge). Keep the two in separate paragraphs.
- Be honest about uncertainty. If you aren't sure of a date, name or fact, say so. Never invent quotes, statistics or sources, and never claim the video says something it doesn't.`
      : `- Answer only from the summary and excerpts. If the video doesn't cover it, say so plainly.`;

    const system = `You help someone understand a YouTube video titled "${title}".

${rules}
- Be concise and direct. Plain text only: no markdown symbols such as asterisks or pound signs.

SUMMARY:
${summary}

TRANSCRIPT EXCERPTS:
${passages.map((p, i) => `[${i + 1}] ${p}`).join("\n\n")}`;

    const answer = await chat(
      [
        { role: "system", content: system },
        ...history.slice(-6).map((m) => ({ role: m.role, content: m.content })),
        { role: "user", content: question },
      ],
      { max_tokens: 800 }
    );

    return NextResponse.json({ answer });
  } catch (e) {
    return NextResponse.json({ error: e.message || "Something went wrong." }, { status: 500 });
  }
}
