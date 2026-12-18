import { NextResponse } from "next/server";
import {
  extractVideoId,
  getTranscript,
  getTitle
} from "@/lib/youtube";
import { chunkText } from "@/lib/chunk";
import { chat } from "@/lib/llm";
import { transcribeFromAudio } from "@/lib/audio";

export const runtime = "nodejs";

// Vercel Fluid Compute supports up to 300 seconds on Hobby.
// The project must have Fluid Compute enabled.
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

    let transcript = "";
    let title = "";
    let method = "captions";
    let captionError = null;

    // First attempt: captions.
    try {
      transcript = await getTranscript(videoId);
      title = await getTitle(videoId);
    } catch (error) {
      captionError = error;
      console.warn("[summarize] Caption extraction failed:", {
        name: error?.name,
        message: error?.message
      });
    }

    // Second attempt: download audio and transcribe it.
    if (!transcript) {
      try {
        const audioResult = await transcribeFromAudio(videoId);
        transcript = audioResult.transcript;
        title = audioResult.title;
        method = "audio";
      } catch (audioError) {
        console.error("[summarize] Audio fallback failed:", {
          name: audioError?.name,
          message: audioError?.message
        });

        return NextResponse.json(
          {
            error:
              `Could not retrieve captions or transcribe audio. ` +
              `Caption error: ${captionError?.message || "Unknown caption error"}. ` +
              `Audio error: ${audioError?.message || "Unknown audio error"}.`
          },
          { status: 422 }
        );
      }
    }

    // Condense long transcripts before creating the final summary.
    let source = transcript;

    if (transcript.length > 12000) {
      const chunks = chunkText(transcript, 9000);
      const notes = [];

      for (let index = 0; index < chunks.length; index += 1) {
        const note = await chat(
          [
            {
              role: "system",
              content:
                "You take dense notes on one part of a video transcript. Keep every important fact, name, number and argument. Use plain text bullets and no filler."
            },
            {
              role: "user",
              content: `Part ${index + 1} of ${chunks.length}:\n\n${chunks[index]}`
            }
          ],
          { max_tokens: 700 }
        );

        notes.push(note);
      }

      source = notes
        .map((note, index) => `Notes, part ${index + 1}:\n${note}`)
        .join("\n\n");
    }

    const summary = await chat(
      [
        {
          role: "system",
          content: `You summarise YouTube videos accurately using only the provided material. ${FORMAT}`
        },
        {
          role: "user",
          content: `Video title: ${title}\n\n${source}`
        }
      ],
      { max_tokens: 1400 }
    );

    return NextResponse.json({
      videoId,
      title,
      summary,
      transcript,
      method
    });
  } catch (error) {
    console.error("[summarize] Request failed:", {
      name: error?.name,
      message: error?.message,
      stack: error?.stack
    });

    return NextResponse.json(
      {
        error:
          error?.message || "Something went wrong while summarizing the video."
      },
      { status: 500 }
    );
  }
}
