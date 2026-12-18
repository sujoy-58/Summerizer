import { YoutubeTranscript } from "youtube-transcript";

// Accepts watch URLs, youtu.be links, shorts, embed links, or a bare 11-char ID.
export function extractVideoId(input = "") {
  const value = input.trim();
  if (/^[\w-]{11}$/.test(value)) return value;
  try {
    const url = new URL(value);
    if (url.hostname === "youtu.be") return url.pathname.slice(1, 12);
    if (url.searchParams.get("v")) return url.searchParams.get("v");
    const m = url.pathname.match(/\/(?:shorts|embed|live|v)\/([\w-]{11})/);
    if (m) return m[1];
  } catch {
    /* not a URL */
  }
  return null;
}

const decode = (s) =>
  s
    .replace(/&amp;#39;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\[(?:Music|Applause|Laughter)\]/gi, " ");

export async function getTranscript(videoId) {
  const items = await YoutubeTranscript.fetchTranscript(videoId);
  const text = items
    .map((i) => decode(i.text))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) throw new Error("This video has no usable captions.");
  return text;
}

export async function getTitle(videoId) {
  try {
    const res = await fetch(
      `https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${videoId}&format=json`
    );
    if (!res.ok) throw new Error();
    return (await res.json()).title;
  } catch {
    return `YouTube video ${videoId}`;
  }
}
