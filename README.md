# Tubenotes - YouTube summarizer chatbot

Paste a YouTube link → get a structured summary → download it as a `.txt` → ask follow-up questions about the video.

**Stack:** Next.js 14 (App Router) + React, `youtube-transcript` (no key needed), and the free [Groq](https://console.groq.com) API running GPT-OSS 120B. Videos without captions are transcribed from audio with `yt-dlp`, `ffmpeg-static`, and Groq's free Whisper.

## Setup

1. Install Node.js 18.17 or newer. On macOS/Linux you also need Python 3.9+ (yt-dlp runs on it); Windows needs nothing extra.
2. Get a free API key (no credit card): https://console.groq.com/keys
3. In this folder:

```bash
npm install
cp .env.example .env.local     # then paste your key into .env.local
npm run dev
```

4. Open http://localhost:3000

## How it works

- `app/api/summarize` fetches the video's captions. Long transcripts are split into chunks, each chunk gets condensed notes, and the notes are merged into one final summary. This keeps every request inside the free tier's token limits.
- `app/api/chat` answers follow-ups by picking the transcript passages most relevant to your question (keyword scoring in `lib/chunk.js`) and sending them with the summary to the model. With "Include background knowledge" switched on, the model may also use its own general knowledge (for example why a speech is famous), and each paragraph is tagged "From the video" or "Background". Background answers come from the model's training, not a live search, so double-check anything important.
- The browser keeps the transcript and chat history, so the server stays stateless.
- Download buttons create `.txt` files in the browser: summary, full transcript, and your Q&A.

## Videos without captions

If captions can't be fetched, the server downloads the audio, converts it to small mono mp3 pieces (10 minutes each), and transcribes each piece with Whisper. The rest (summary, Q&A, downloads) works the same.

- Default cap is 60 minutes (`MAX_AUDIO_MINUTES`). Groq's free Whisper allows about 2 hours of audio per hour and 8 hours per day.
- Expect roughly 20-60 seconds per 10 minutes of video, mostly download time.
- This needs to run where yt-dlp and ffmpeg can execute, so use your own machine or a VPS/Docker host. It will not work on Vercel's serverless functions.
- If downloads start failing, YouTube changed something: run `npm rebuild youtube-dl-exec` to fetch the latest yt-dlp.

## Notes

- Private, age-restricted, or region-blocked videos can't be fetched at all.
- Free tier limits are per minute; the app retries automatically if it hits one.
- To change the model, set `GROQ_MODEL` in `.env.local`.
- Deploy on Vercel: import the repo, add `GROQ_API_KEY` as an environment variable. Cloud IPs are often blocked by YouTube, so if fetching fails only in production, run it locally.
