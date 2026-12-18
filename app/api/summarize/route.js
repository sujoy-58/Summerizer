import { NextResponse } from "next/server";
import { extractVideoId, getTranscript, getTitle } from "@/lib/youtube";
import { chunkText } from "@/lib/chunk";
import { chat } from "@/lib/llm";
import { transcribeFromAudio } from "@/lib/audio";

export const maxDuration = 300;

const FORMAT = `Write the summary as plain text (no markdown symbols like ** or #), using exactly these sections:

OVERVIEW
2-3 sentences on what the video is about.

KEY POINTS
- 6 to 10 bullet points, each one a complete idea.

DETAILED SUMMARY
Several short paragraphs that follow the video's order.

TAKEAWAYS
- 3 to 5 practical or memorable conclusions.`;

export async function POST(req) {
  try {
    const { url } = await req.json();
    const videoId = extractVideoId(url);
    if (!videoId) {
      return NextResponse.json({ error: "That doesn't look like a YouTube link." }, { status: 400 });
    }

    let transcript;
    let title;
    let method = "captions";
    try {
      transcript = await getTranscript(videoId);
      title = await getTitle(videoId);
    } catch {
      // No captions: fall back to downloading the audio and transcribing it with Whisper.
      try {
        const result = await transcribeFromAudio(videoId);
        transcript = result.transcript;
        title = result.title;
        method = "audio";
      } catch (e) {
        return NextResponse.json({ error: e.message }, { status: 422 });
      }
    }

    let source = transcript;
    // Long video: summarise each chunk first (map), then combine the notes (reduce).
    if (transcript.length > 12000) {
      const chunks = chunkText(transcript, 9000);
      const notes = [];
      for (let i = 0; i < chunks.length; i++) {
        notes.push(
          await chat(
            [
              {
                role: "system",
                content:
                  "You take dense notes on one part of a video transcript. Keep every important fact, name, number and argument. Plain text bullets, no filler.",
              },
              { role: "user", content: `Part ${i + 1} of ${chunks.length}:\n\n${chunks[i]}` },
            ],
            { max_tokens: 700 }
          )
        );
      }
      source = notes.map((n, i) => `Notes, part ${i + 1}:\n${n}`).join("\n\n");
    }

    const summary = await chat(
      [
        {
          role: "system",
          content: `You summarise YouTube videos accurately using only the provided material. ${FORMAT}`,
        },
        { role: "user", content: `Video title: ${title}\n\n${source}` },
      ],
      { max_tokens: 1400 }
    );

    return NextResponse.json({ videoId, title, summary, transcript, method });
  } catch (e) {
    return NextResponse.json({ error: e.message || "Something went wrong." }, { status: 500 });
  }
}
