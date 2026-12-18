// Server-side audio fallback:
// yt-dlp downloads audio -> FFmpeg splits it -> Groq Whisper transcribes it.
import "server-only";

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const run = promisify(execFile);

const MAX_MINUTES = Number(process.env.MAX_AUDIO_MINUTES) || 10;
const WHISPER_MODEL =
  process.env.WHISPER_MODEL || "whisper-large-v3-turbo";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function getProcessError(error, label) {
  const details = [
    error?.message,
    error?.stderr ? `stderr: ${String(error.stderr).slice(0, 1200)}` : "",
    error?.stdout ? `stdout: ${String(error.stdout).slice(0, 500)}` : "",
    error?.code !== undefined ? `exit code: ${error.code}` : "",
  ].filter(Boolean);

  console.error(`[audio] ${label}`, details.join("\n"));

  return details.join(" | ") || "Unknown process error";
}

async function transcribeSegment(file, index) {
  const buffer = await fs.readFile(file);

  for (let attempt = 0; attempt < 4; attempt += 1) {
    const form = new FormData();
    form.append(
      "file",
      new Blob([buffer], { type: "audio/mpeg" }),
      `part-${index}.mp3`
    );
    form.append("model", WHISPER_MODEL);
    form.append("response_format", "json");
    form.append("temperature", "0");

    const response = await fetch(
      "https://api.groq.com/openai/v1/audio/transcriptions",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
        },
        body: form,
        signal: AbortSignal.timeout(45_000),
      }
    );

    if (response.status === 429) {
      const retryAfter =
        Number(response.headers.get("retry-after")) || 8 + attempt * 8;
      await sleep(Math.min(retryAfter, 30) * 1000);
      continue;
    }

    if (!response.ok) {
      const responseText = await response.text();
      throw new Error(
        `Groq Whisper failed (${response.status}): ${responseText.slice(0, 700)}`
      );
    }

    const data = await response.json();
    return String(data.text || "").trim();
  }

  throw new Error("Groq Whisper rate limit reached. Please try again later.");
}

export async function transcribeFromAudio(videoId) {
  if (!process.env.GROQ_API_KEY) {
    throw new Error("GROQ_API_KEY is missing in the Netlify environment variables.");
  }

  const videoUrl = `https://www.youtube.com/watch?v=${videoId}`;
  let youtubedl;
  let ffmpeg;

  try {
    const ytdlModule = await import("youtube-dl-exec");
    youtubedl = ytdlModule.default ?? ytdlModule;

    const ffmpegModule = await import("ffmpeg-static");
    ffmpeg = ffmpegModule.default ?? ffmpegModule;

    if (!ffmpeg) {
      throw new Error("ffmpeg-static did not provide an executable path.");
    }
  } catch (error) {
    const detail = getProcessError(error, "Could not load yt-dlp/FFmpeg");
    throw new Error(`Audio tools are unavailable in this deployment: ${detail}`);
  }

  let info;
  try {
    info = await youtubedl(videoUrl, {
      dumpSingleJson: true,
      noWarnings: true,
      noPlaylist: true,
      socketTimeout: 15,
      retries: 1,
    });
  } catch (error) {
    const detail = getProcessError(error, "yt-dlp metadata request failed");
    throw new Error(
      `yt-dlp could not read this YouTube video. This can happen when YouTube blocks the server's IP, the video is restricted, or yt-dlp cannot run. Details: ${detail}`
    );
  }

  if (info?.duration && info.duration > MAX_MINUTES * 60) {
    throw new Error(
      `This video is ${Math.ceil(info.duration / 60)} minutes long. The Netlify audio fallback is currently limited to ${MAX_MINUTES} minutes.`
    );
  }

  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "summerizer-"));

  try {
    try {
      await youtubedl(videoUrl, {
        format: "bestaudio/best",
        noPlaylist: true,
        noWarnings: true,
        socketTimeout: 15,
        retries: 1,
        output: path.join(tempDir, "source.%(ext)s"),
      });
    } catch (error) {
      const detail = getProcessError(error, "yt-dlp audio download failed");
      throw new Error(`YouTube audio download failed. Details: ${detail}`);
    }

    const sourceFile = (await fs.readdir(tempDir)).find((name) =>
      name.startsWith("source.")
    );

    if (!sourceFile) {
      throw new Error("yt-dlp finished without creating an audio file.");
    }

    try {
      await run(
        ffmpeg,
        [
          "-y",
          "-i",
          path.join(tempDir, sourceFile),
          "-vn",
          "-ac",
          "1",
          "-ar",
          "16000",
          "-b:a",
          "32k",
          "-f",
          "segment",
          "-segment_time",
          "600",
          "-reset_timestamps",
          "1",
          path.join(tempDir, "part-%03d.mp3"),
        ],
        {
          timeout: 25_000,
          maxBuffer: 10 * 1024 * 1024,
        }
      );
    } catch (error) {
      const detail = getProcessError(error, "FFmpeg conversion failed");
      throw new Error(`FFmpeg could not process the downloaded audio. Details: ${detail}`);
    }

    const parts = (await fs.readdir(tempDir))
      .filter((name) => name.startsWith("part-") && name.endsWith(".mp3"))
      .sort();

    if (!parts.length) {
      throw new Error("FFmpeg did not create any MP3 segments.");
    }

    const transcripts = [];
    for (let index = 0; index < parts.length; index += 1) {
      transcripts.push(
        await transcribeSegment(path.join(tempDir, parts[index]), index)
      );
    }

    const transcript = transcripts.join(" ").replace(/\s+/g, " ").trim();

    if (!transcript) {
      throw new Error("Whisper did not detect any speech in this video.");
    }

    return {
      transcript,
      title: info.title || `YouTube video ${videoId}`,
    };
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}
