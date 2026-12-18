import { NextResponse } from "next/server";
import { extractVideoId, getTranscript, getTitle } from "@/lib/youtube";
import { chunkText } from "@/lib/chunk";
import { chat } from "@/lib/llm";
import { transcribeFromAudio } from "@/lib/audio";

// Netlify synchronous functions have a 60-second execution limit.
// This value does not increase Netlify's platform limit.
export const runtime = "nodejs";
export const maxDuration = 60;

const FORMAT = `Write the summary as plain text (no markdown symbols like ** or #), using exactly these sections:

OVERVIEW
2-3 sentences on what the video is about.

KEY POINTS
- 6 to 10 bullet points, each one a complete idea.

DETAILED SUMMARY
Several short paragraphs that follow the video's order.

TAKEAWAYS
- 3 to 5 practical or memorable conclusions.`;

export async function POST(request) {
  try {
    const body = await request.json().catch(() => null);
    const url = typeof body?.url === "string" ? body.url.trim() : "";

    if (!url) {
      return NextResponse.json(
        { error: "Please provide a YouTube URL." },
        { status: 400 }
      );
    }

    const videoId = extractVideoId(url);

    if (!videoId) {
      return NextResponse.json(
        { error: "That doesn't look like a valid YouTube link." },
        { status: 400 }
      );
    }

    let transcript;
    let title;
    let method = "captions";
    let captionsError = null;

    try {
      transcript = await getTranscript(videoId);
      title = await getTitle(videoId);
    } catch (error) {
      captionsError = error;
      console.warn("[summarize] Caption extraction failed:", {
        message: error?.message,
        name: error?.name,
      });
    }

    if (!transcript) {
      try {
        const result = await transcribeFromAudio(videoId);
        transcript = result.transcript;
        title = result.title;
        method = "audio";
      } catch (audioError) {
        console.error("[summarize] Audio fallback failed:", {
          message: audioError?.message,
          name: audioError?.name,
        });

        return NextResponse.json(
          {
            error:
              `Could not retrieve captions or transcribe audio. ` +
              `Caption error: ${captionsError?.message || "Unknown caption error"}. ` +
              `Audio error: ${audioError?.message || "Unknown audio error"}.`,
          },
          { status: 422 }
        );
      }
    }

    let source = transcript;

    if (transcript.length > 12000) {
      const chunks = chunkText(transcript, 9000);
      const notes = [];

      for (let index = 0; index < chunks.length; index += 1) {
        notes.push(
          await chat(
            [
              {
                role: "system",
                content:
                  "You take dense notes on one part of a video transcript. Keep every important fact, name, number and argument. Plain text bullets, no filler.",
              },
              {
                role: "user",
                content: `Part ${index + 1} of ${chunks.length}:\n\n${chunks[index]}`,
              },
            ],
            { max_tokens: 700 }
          )
        );
      }

      source = notes
        .map((note, index) => `Notes, part ${index + 1}:\n${note}`)
        .join("\n\n");
    }

    const summary = await chat(
      [
        {
          role: "system",
          content: `You summarise YouTube videos accurately using only the provided material. ${FORMAT}`,
        },
        {
          role: "user",
          content: `Video title: ${title}\n\n${source}`,
        },
      ],
      { max_tokens: 1400 }
    );

    return NextResponse.json({
      videoId,
      title,
      summary,
      transcript,
      method,
    });
  } catch (error) {
    console.error("[summarize] Request failed:", error);

    return NextResponse.json(
      { error: error?.message || "Something went wrong while summarizing." },
      { status: 500 }
    );
  }
}
