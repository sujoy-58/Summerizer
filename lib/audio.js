// Fallback for videos without captions:
// download audio (yt-dlp) -> shrink + split into 10-minute pieces (ffmpeg) -> transcribe (Groq Whisper, free).
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const run = promisify(execFile);
const MAX_MINUTES = Number(process.env.MAX_AUDIO_MINUTES) || 60;
const WHISPER_MODEL = process.env.WHISPER_MODEL || "whisper-large-v3-turbo";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function transcribeSegment(file, index) {
  const buffer = await fs.readFile(file);
  for (let attempt = 0; attempt < 5; attempt++) {
    const form = new FormData();
    form.append("file", new Blob([buffer], { type: "audio/mpeg" }), `part-${index}.mp3`);
    form.append("model", WHISPER_MODEL);
    form.append("response_format", "json");
    form.append("temperature", "0");

    const res = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.GROQ_API_KEY}` },
      body: form,
    });

    if (res.status === 429) {
      const wait = Number(res.headers.get("retry-after")) || 10 + attempt * 8;
      await sleep(Math.min(wait, 45) * 1000);
      continue;
    }
    if (!res.ok) {
      throw new Error(`Audio transcription failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
    }
    return (await res.json()).text.trim();
  }
  throw new Error("Rate limit reached on the free transcription API. Wait a minute and try again.");
}

export async function transcribeFromAudio(videoId) {
  if (!process.env.GROQ_API_KEY) {
    throw new Error("GROQ_API_KEY is missing. Add it to .env.local and restart the server.");
  }

  const ytdlModule = await import("youtube-dl-exec");
  const youtubedl = ytdlModule.default ?? ytdlModule;
  const ffmpegModule = await import("ffmpeg-static");
  const ffmpeg = ffmpegModule.default ?? ffmpegModule;
  const url = `https://www.youtube.com/watch?v=${videoId}`;

  let info;
  try {
    info = await youtubedl(url, { dumpSingleJson: true, noWarnings: true, noPlaylist: true });
  } catch (e) {
    throw new Error(
      "No captions, and the audio couldn't be fetched either (private, age-restricted, or blocked video)."
    );
  }
  if (info.duration && info.duration > MAX_MINUTES * 60) {
    throw new Error(
      `No captions, and the video is ${Math.round(info.duration / 60)} min long. The audio fallback is limited to ${MAX_MINUTES} min (change MAX_AUDIO_MINUTES to raise it).`
    );
  }

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "tubenotes-"));
  try {
    await youtubedl(url, {
      format: "bestaudio/best",
      noPlaylist: true,
      noWarnings: true,
      output: path.join(dir, "source.%(ext)s"),
    });
    const source = (await fs.readdir(dir)).find((f) => f.startsWith("source."));
    if (!source) throw new Error("Audio download produced no file.");

    // mono 16 kHz 32 kbps mp3 in 10-minute pieces (about 2.4 MB each, far below the 25 MB upload cap)
    await run(ffmpeg, [
      "-y", "-i", path.join(dir, source),
      "-vn", "-ac", "1", "-ar", "16000", "-b:a", "32k",
      "-f", "segment", "-segment_time", "600", "-reset_timestamps", "1",
      path.join(dir, "part-%03d.mp3"),
    ]);

    const parts = (await fs.readdir(dir)).filter((f) => f.startsWith("part-")).sort();
    if (!parts.length) throw new Error("Audio conversion produced no segments.");

    const texts = [];
    for (let i = 0; i < parts.length; i++) {
      texts.push(await transcribeSegment(path.join(dir, parts[i]), i));
    }
    const transcript = texts.join(" ").replace(/\s+/g, " ").trim();
    if (!transcript) throw new Error("No speech was detected in this video.");
    return { transcript, title: info.title };
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}
