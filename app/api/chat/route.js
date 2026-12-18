import { NextResponse } from "next/server";
import { retrieve } from "@/lib/chunk";
import { chat } from "@/lib/llm";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request) {
  try {
    const body = await request.json().catch(() => null);

    const question =
      typeof body?.question === "string" ? body.question.trim() : "";
    const title =
      typeof body?.title === "string" ? body.title : "this video";
    const summary =
      typeof body?.summary === "string" ? body.summary : "";
    const transcript =
      typeof body?.transcript === "string" ? body.transcript : "";
    const outsideKnowledge = body?.outsideKnowledge !== false;

    const history = Array.isArray(body?.history)
      ? body.history
          .filter(
            (message) =>
              message &&
              ["user", "assistant"].includes(message.role) &&
              typeof message.content === "string"
          )
          .slice(-6)
          .map((message) => ({
            role: message.role,
            content: message.content.slice(0, 4000)
          }))
      : [];

    if (!question) {
      return NextResponse.json(
        { error: "Ask a question first." },
        { status: 400 }
      );
    }

    if (!summary || !transcript) {
      return NextResponse.json(
        { error: "Summarize a video before asking questions." },
        { status: 400 }
      );
    }

    const passages = retrieve(question, transcript, 4, 3000);

    const rules = outsideKnowledge
      ? `- For what the video says, shows or argues: answer from the summary and excerpts.
- For context beyond the video: use your general knowledge and clearly label it as background.
- If you cannot identify something confidently, say so instead of guessing.
- Start each paragraph with either "From the video:" or "Background:".
- Be honest about uncertainty. Never invent quotes, statistics or sources.`
      : `- Answer only from the summary and excerpts. If the video does not cover it, say so plainly.
- Start each paragraph with "From the video:".`;

    const system = `You help someone understand a YouTube video titled "${title}".

${rules}
- Be concise and direct. Plain text only.

SUMMARY:
${summary.slice(0, 12000)}

TRANSCRIPT EXCERPTS:
${passages
  .map((passage, index) => `[${index + 1}] ${passage}`)
  .join("\n\n")}`;

    const answer = await chat(
      [
        { role: "system", content: system },
        ...history,
        { role: "user", content: question }
      ],
      { max_tokens: 800 }
    );

    return NextResponse.json({ answer });
  } catch (error) {
    console.error("[chat] Request failed:", {
      name: error?.name,
      message: error?.message
    });

    return NextResponse.json(
      { error: error?.message || "Something went wrong." },
      { status: 500 }
    );
  }
}
