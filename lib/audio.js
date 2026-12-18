// Audio fallback:
// standalone yt-dlp -> FFmpeg -> Groq Whisper.
// This avoids youtube-dl-exec's dependency on a system-installed python3.
import "server-only";

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import { constants } from "node:fs";
import os from "node:os";
import path from "node:path";
import ffmpegStatic from "ffmpeg-static";

const run = promisify(execFile);

const YTDLP_FILENAME =
  process.platform === "win32" ? "yt-dlp.exe" : "yt-dlp";

const YTDLP_PATH = path.join(process.cwd(), "bin", YTDLP_FILENAME);
const MAX_MINUTES = Number(process.env.MAX_AUDIO_MINUTES) || 10;
const WHISPER_MODEL =
  process.env.WHISPER_MODEL || "whisper-large-v3-turbo";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function logProcessError(label, error) {
  console.error(`[audio] ${label}`, {
    message: error?.message,
    stderr: error?.stderr,
    stdout: error?.stdout,
    code: error?.code,
    signal: error?.signal
  });
}

async function runYtDlp(args, timeout = 45_000) {
  return run(YTDLP_PATH, args, {
    timeout,
    maxBuffer: 20 * 1024 * 1024,
    windowsHide: true
  });
}

async function transcribeSegment(filePath, index) {
  const audioBuffer = await fs.readFile(filePath);

  for (let attempt = 0; attempt < 4; attempt += 1) {
    const form = new FormData();

    form.append(
      "file",
      new Blob([audioBuffer], { type: "audio/mpeg" }),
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
          Authorization: `Bearer ${process.env.GROQ_API_KEY}`
        },
        body: form,
        signal: AbortSignal.timeout(45_000)
      }
    );

    if (response.status === 429) {
      const retryAfter =
        Number(response.headers.get("retry-after")) || 8 + attempt * 8;

      await sleep(Math.min(retryAfter, 30) * 1000);
      continue;
    }

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(
        `Groq Whisper failed (${response.status}): ${errorText.slice(0, 700)}`
      );
    }

    const data = await response.json();
    return String(data?.text || "").trim();
  }

  throw new Error("Groq Whisper rate limit reached. Please try again later.");
}

export async function transcribeFromAudio(videoId) {
  if (!process.env.GROQ_API_KEY) {
    throw new Error("GROQ_API_KEY is missing in the server environment.");
  }

  try {
    await fs.access(YTDLP_PATH, constants.X_OK);
  } catch {
    throw new Error(
      `The standalone yt-dlp executable is missing or not executable at ${YTDLP_PATH}. Check the Vercel build log and Next.js outputFileTracingIncludes.`
    );
  }

  const ffmpegPath = ffmpegStatic;

  if (!ffmpegPath) {
    throw new Error(
      "FFmpeg executable is unavailable. Check the ffmpeg-static installation and Vercel function bundle."
    );
  }

  const videoUrl = `https://www.youtube.com/watch?v=${videoId}`;

  // Step 1: fetch video metadata.
  let info;

  try {
    const { stdout } = await runYtDlp(
      [
        "--dump-single-json",
        "--no-warnings",
        "--no-playlist",
        "--no-progress",
        "--socket-timeout",
        "15",
        "--retries",
        "1",
        videoUrl
      ],
      30_000
    );

    info = JSON.parse(stdout);
  } catch (error) {
    logProcessError("yt-dlp metadata extraction failed", error);

    throw new Error(
      `yt-dlp could not read this YouTube video. Check whether the video is public and whether YouTube is blocking the server IP. Details: ${error?.message || "Unknown yt-dlp error"}`
    );
  }

  if (info?.duration && info.duration > MAX_MINUTES * 60) {
    throw new Error(
      `This video is ${Math.ceil(info.duration / 60)} minutes long. The audio fallback limit is ${MAX_MINUTES} minutes. Set MAX_AUDIO_MINUTES to change it.`
    );
  }

  const tempDirectory = await fs.mkdtemp(
    path.join(os.tmpdir(), "summerizer-")
  );

  try {
    // Step 2: download the best available audio stream.
    try {
      await runYtDlp(
        [
          "--format",
          "bestaudio/best",
          "--no-playlist",
          "--no-progress",
          "--socket-timeout",
          "15",
          "--retries",
          "1",
          "--output",
          path.join(tempDirectory, "source.%(ext)s"),
          videoUrl
        ],
        120_000
      );
    } catch (error) {
      logProcessError("yt-dlp audio download failed", error);
      throw new Error(
        `YouTube audio download failed: ${error?.message || "Unknown yt-dlp error"}`
      );
    }

    const sourceFilename = (await fs.readdir(tempDirectory)).find((name) =>
      name.startsWith("source.")
    );

    if (!sourceFilename) {
      throw new Error("yt-dlp completed without creating an audio file.");
    }

    // Step 3: convert audio to small mono MP3 segments for Whisper.
    try {
      await run(
        ffmpegPath,
        [
          "-y",
          "-i",
          path.join(tempDirectory, sourceFilename),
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
          path.join(tempDirectory, "part-%03d.mp3")
        ],
        {
          timeout: 45_000,
          maxBuffer: 10 * 1024 * 1024,
          windowsHide: true
        }
      );
    } catch (error) {
      logProcessError("FFmpeg conversion failed", error);
      throw new Error(
        `FFmpeg could not convert the downloaded audio: ${error?.message || "Unknown FFmpeg error"}`
      );
    }

    // Step 4: transcribe each generated segment.
    const segments = (await fs.readdir(tempDirectory))
      .filter((name) => /^part-\d+\.mp3$/.test(name))
      .sort();

    if (!segments.length) {
      throw new Error("FFmpeg did not create any MP3 segments.");
    }

    const transcriptParts = [];

    for (let index = 0; index < segments.length; index += 1) {
      const segmentPath = path.join(tempDirectory, segments[index]);
      const text = await transcribeSegment(segmentPath, index);
      transcriptParts.push(text);
    }

    const transcript = transcriptParts
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();

    if (!transcript) {
      throw new Error("Whisper did not detect speech in this video.");
    }

    return {
      transcript,
      title: info?.title || `YouTube video ${videoId}`
    };
  } finally {
    await fs.rm(tempDirectory, {
      recursive: true,
      force: true
    });
  }
}
