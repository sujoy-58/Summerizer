import { YoutubeTranscript } from "youtube-transcript";

// Accepts watch URLs, youtu.be links, shorts, embed links, or a bare 11-char ID.
export function extractVideoId(input = "") {
  const value = input.trim();

  if (/^[\w-]{11}$/.test(value)) return value;

  try {
    const url = new URL(value);

    if (url.hostname === "youtu.be") return url.pathname.slice(1, 12);
    if (url.searchParams.get("v")) return url.searchParams.get("v");

    const match = url.pathname.match(/\/(?:shorts|embed|live|v)\/([\w-]{11})/);
    if (match) return match[1];
  } catch {
    // Not a valid URL.
  }

  return null;
}

const decode = (value) =>
  value
    .replace(/&amp;#39;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\[(?:Music|Applause|Laughter)\]/gi, " ");

export async function getTranscript(videoId) {
  const items = await YoutubeTranscript.fetchTranscript(videoId);

  const transcript = items
    .map((item) => decode(item.text))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();

  if (!transcript) {
    throw new Error("This video has no usable captions.");
  }

  return transcript;
}

export async function getTitle(videoId) {
  try {
    const response = await fetch(
      `https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${videoId}&format=json`,
      { signal: AbortSignal.timeout(10000) }
    );

    if (!response.ok) throw new Error("YouTube oEmbed request failed.");

    return (await response.json()).title;
  } catch {
    return `YouTube video ${videoId}`;
  }
}
