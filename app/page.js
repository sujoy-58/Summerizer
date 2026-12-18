"use client";

import { useEffect, useRef, useState } from "react";

const SUGGESTIONS = [
  "Why is this video significant?",
  "Give me the background and context",
  "Who is the speaker or creator?",
  "What are the main arguments?",
];

function downloadTxt(filename, content) {
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

const slug = (s) =>
  s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50) || "video";

// The model writes plain text with headings like "KEY POINTS". Turn that into sections we can style.
function parseSummary(text) {
  const sections = [];
  let current = null;
  for (const raw of text.split("\n")) {
    const line = raw.replace(/[*#]/g, "").trim();
    if (!line) continue;
    if (/^[A-Z][A-Z &]{3,}$/.test(line)) {
      current = { title: line[0] + line.slice(1).toLowerCase(), paras: [], bullets: [] };
      sections.push(current);
      continue;
    }
    if (!current) {
      current = { title: "Summary", paras: [], bullets: [] };
      sections.push(current);
    }
    if (/^[-•]\s+/.test(line)) current.bullets.push(line.replace(/^[-•]\s+/, ""));
    else current.paras.push(line);
  }
  return sections;
}

// Answers label each paragraph "From the video:" or "Background:". Show those as tags.
function parseAnswer(text) {
  return text
    .split(/\n{2,}/)
    .filter(Boolean)
    .map((p) => {
      const m = p.match(/^(From the video|Background)\s*:\s*/i);
      if (!m) return { kind: null, text: p };
      return { kind: m[1].toLowerCase().startsWith("from") ? "video" : "background", text: p.slice(m[0].length) };
    });
}

export default function Home() {
  const [url, setUrl] = useState("");
  const [video, setVideo] = useState(null); // { videoId, title, summary, transcript, method }
  const [messages, setMessages] = useState([]);
  const [question, setQuestion] = useState("");
  const [outside, setOutside] = useState(true);
  const [loading, setLoading] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const logRef = useRef(null);

  useEffect(() => {
    if (!loading) return;
    setElapsed(0);
    const t = setInterval(() => setElapsed((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [loading]);

  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [messages, asking]);

  async function summarize(e) {
    e.preventDefault();
    if (!url.trim() || loading) return;
    setLoading(true);
    setError("");
    setVideo(null);
    setMessages([]);
    try {
      const res = await fetch("/api/summarize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setVideo(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function send(text) {
    const q = text.trim();
    if (!q || asking || !video) return;
    const history = messages;
    setMessages([...history, { role: "user", content: q }]);
    setQuestion("");
    setAsking(true);
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: q,
          title: video.title,
          summary: video.summary,
          transcript: video.transcript,
          history,
          outsideKnowledge: outside,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setMessages((m) => [...m, { role: "assistant", content: data.answer }]);
    } catch (err) {
      setMessages((m) => [...m, { role: "assistant", content: err.message, failed: true }]);
    } finally {
      setAsking(false);
    }
  }

  async function copySummary() {
    try {
      await navigator.clipboard.writeText(video.summary);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      /* clipboard blocked */
    }
  }

  const header = video
    ? `${video.title}\nhttps://www.youtube.com/watch?v=${video.videoId}\nSaved ${new Date().toLocaleString()}\n\n`
    : "";
  const words = video ? video.transcript.split(/\s+/).length : 0;
  const sections = video ? parseSummary(video.summary) : [];

  return (
    <main className="wrap">
      <nav className="brand" aria-label="Tubenotes">
        <span className="mark" aria-hidden="true" />
        Tubenotes
      </nav>

      {!video && !loading && (
        <header className="hero">
          <h1>Watch less. Know more.</h1>
          <p>
            Paste a YouTube link and get written notes you can download. Then ask about the video itself, or about
            the story behind it.
          </p>
        </header>
      )}

      <form className="bar" onSubmit={summarize}>
        <input
          type="text"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="Paste a YouTube link"
          aria-label="YouTube link"
        />
        <button type="submit" className="primary" disabled={loading || !url.trim()}>
          {loading ? "Working…" : "Summarize"}
        </button>
      </form>

      {error && (
        <div className="error" role="alert">
          <strong>That didn't work.</strong> {error}
        </div>
      )}

      {loading && (
        <section className="panel summary skeleton" aria-live="polite">
          <p className="status">
            {elapsed < 12
              ? "Getting the transcript…"
              : elapsed < 40
              ? "Writing your notes…"
              : "Still working. Videos without captions are transcribed from audio, which can take a few minutes."}
          </p>
          <span className="bone w80" />
          <span className="bone w95" />
          <span className="bone w60" />
          <span className="bone w90" />
          <span className="bone w70" />
        </section>
      )}

      {video && (
        <>
          <section className="card">
            <img src={`https://i.ytimg.com/vi/${video.videoId}/hqdefault.jpg`} alt="" className="thumb" />
            <div className="card-body">
              <h2>
                <a href={`https://www.youtube.com/watch?v=${video.videoId}`} target="_blank" rel="noreferrer">
                  {video.title}
                </a>
              </h2>
              <p className="meta">
                {words.toLocaleString()} words · {video.method === "audio" ? "Transcribed from audio" : "From captions"}
              </p>
              <div className="actions">
                <button onClick={() => downloadTxt(`${slug(video.title)}-summary.txt`, header + video.summary)}>
                  Download summary
                </button>
                <button onClick={() => downloadTxt(`${slug(video.title)}-transcript.txt`, header + video.transcript)}>
                  Download transcript
                </button>
                <button
                  disabled={!messages.length}
                  onClick={() =>
                    downloadTxt(
                      `${slug(video.title)}-qa.txt`,
                      header + messages.map((m) => `${m.role === "user" ? "Q" : "A"}: ${m.content}`).join("\n\n")
                    )
                  }
                >
                  Download Q&amp;A
                </button>
              </div>
            </div>
          </section>

          <div className="grid">
            <section className="panel summary" aria-labelledby="sum-h">
              <div className="panel-head">
                <h2 id="sum-h">Summary</h2>
                <button className="mini" onClick={copySummary}>
                  {copied ? "Copied" : "Copy"}
                </button>
              </div>
              <div className="prose">
                {sections.map((s) => (
                  <div key={s.title} className="block">
                    <h3>{s.title}</h3>
                    {s.paras.map((p, i) => (
                      <p key={i}>{p}</p>
                    ))}
                    {s.bullets.length > 0 && (
                      <ul>
                        {s.bullets.map((b, i) => (
                          <li key={i}>{b}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))}
              </div>
            </section>

            <section className="panel chat" aria-labelledby="chat-h">
              <div className="panel-head">
                <h2 id="chat-h">Ask anything</h2>
              </div>

              <label className="switch">
                <input type="checkbox" role="switch" checked={outside} onChange={(e) => setOutside(e.target.checked)} />
                <span className="track" aria-hidden="true" />
                <span className="switch-text">
                  Include background knowledge
                  <small>
                    {outside
                      ? "Answers can go beyond the video. Each part is tagged so you can tell the source."
                      : "Answers use only what the video says."}
                  </small>
                </span>
              </label>

              <div className="log" ref={logRef}>
                {messages.length === 0 && (
                  <div className="empty">
                    <p>Try one of these, or write your own.</p>
                    <div className="chips">
                      {SUGGESTIONS.map((s) => (
                        <button key={s} className="chip" onClick={() => send(s)}>
                          {s}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {messages.map((m, i) =>
                  m.role === "user" ? (
                    <div key={i} className="msg user">
                      {m.content}
                    </div>
                  ) : (
                    <div key={i} className={`msg assistant ${m.failed ? "failed" : ""}`}>
                      {m.failed
                        ? m.content
                        : parseAnswer(m.content).map((part, j) => (
                            <div key={j} className="part">
                              {part.kind && (
                                <span className={`tag ${part.kind}`}>
                                  {part.kind === "video" ? "From the video" : "Background"}
                                </span>
                              )}
                              <p>{part.text}</p>
                            </div>
                          ))}
                    </div>
                  )
                )}
                {asking && <div className="msg assistant thinking">Thinking…</div>}
              </div>

              <form
                className="compose"
                onSubmit={(e) => {
                  e.preventDefault();
                  send(question);
                }}
              >
                <input
                  type="text"
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  placeholder="Why is this speech famous?"
                  aria-label="Your question"
                />
                <button type="submit" className="send" disabled={asking || !question.trim()}>
                  Send
                </button>
              </form>
            </section>
          </div>
        </>
      )}
    </main>
  );
}
