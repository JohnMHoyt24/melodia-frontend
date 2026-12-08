import {
  type CSSProperties,
  type FormEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowDown, Pin, Plus, Send, X } from "lucide-react";
import { rememberChat } from "../lib/lastChat";
import { LibraryButton } from "../components/LibraryButton";
import { PlaylistProposalCard } from "../components/PlaylistProposalCard";
import { ArtistCard } from "../components/ui/ArtistCard";
import { Button } from "../components/ui/Button";
import { DisplayHeading } from "../components/ui/DisplayHeading";
import { Equalizer } from "../components/ui/Equalizer";
import { RevealText } from "../components/ui/RevealText";
import { useLibrary } from "../lib/useLibrary";
import {
  api,
  type ChatMessage,
  type ChatThreadSummary,
  type PlaylistProposal,
  type RecommendedArtist,
} from "../lib/api";

const PIN_KEY = "melodia.sidebarPinned";

const DEFAULT_PROMPTS = [
  "Recommend some artists I might like",
  "Help me discover new music",
  "Find artists similar to my library",
  "Surprise me with something different",
  "Make me a playlist from my library",
];

function prefersReducedMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function addTo(set: Set<string>, id: string) {
  return new Set(set).add(id);
}

function readPinned() {
  try {
    return localStorage.getItem(PIN_KEY) === "true";
  } catch {
    return false;
  }
}

// "sending": waiting for the reply; "verifying": reply shown, artists still arriving.
type SendState = "idle" | "sending" | "verifying";
type ThreadLoadState = "idle" | "loading" | "error";

export function Chat() {
  const { threadId } = useParams<{ threadId: string }>();
  const navigate = useNavigate();
  
  const library = useLibrary();
  const [pinned, setPinned] = useState(readPinned);
  const [threads, setThreads] = useState<ChatThreadSummary[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [threadLoadState, setThreadLoadState] = useState<ThreadLoadState>("idle");
  const [prompt, setPrompt] = useState("");
  const [sendState, setSendState] = useState<SendState>("idle");
  const [error, setError] = useState<string | null>(null);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  // The thread a streamed turn is writing into. Navigating to a new thread's URL mid-turn
  // must not refetch it over the in-progress messages, and a turn whose thread the user
  // has left must stop updating the screen.
  const streamingThreadRef = useRef<string | null>(null);
  // Where to scroll once the next messages update renders (see the layout effect below).
  const pendingScrollRef = useRef<"bottom" | string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const [atEnd, setAtEnd] = useState(true);
  // Messages that arrived during this visit (vs. loaded history): these animate in.
  const [liveIds, setLiveIds] = useState<Set<string>>(new Set());

  function togglePinned() {
    const next = !pinned;
    setPinned(next);
    try {
      localStorage.setItem(PIN_KEY, String(next));
    } catch {
      // ignore storage failures; pin state just won't persist
    }
  }

  function refreshThreads() {
    api.listThreads().then(setThreads).catch(() => undefined);
  }

  useEffect(() => {
    refreshThreads();
  }, []);

  // Separate from the load below, which skips threads created mid-stream.
  useEffect(() => {
    rememberChat(threadId);
  }, [threadId]);

  useEffect(() => {
    if (threadId && threadId === streamingThreadRef.current) return;
    streamingThreadRef.current = null;
    if (!threadId) {
      setMessages([]);
      return;
    }
    setThreadLoadState("loading");
    api
      .getThread(threadId)
      .then((thread) => {
        pendingScrollRef.current = "bottom";
        setLiveIds(new Set());
        setMessages(thread.messages);
        setThreadLoadState("idle");
      })
      .catch(() => setThreadLoadState("error"));
  }, [threadId]);

  // Scrolling happens only on the user's own actions, never as a reply streams in - the
  // reader stays where they are and scrolls on as they read, like ChatGPT/Claude:
  // opening a thread jumps (no animation) to its latest turn; sending glides the new
  // message to the top of the screen so the reply unfolds below it.
  useLayoutEffect(() => {
    const target = pendingScrollRef.current;
    if (target === null) return;
    pendingScrollRef.current = null;
    if (target === "bottom") {
      endRef.current?.scrollIntoView({ block: "end", behavior: "instant" });
      return;
    }
    const element = document.querySelector(`[data-message-id="${target}"]`);
    element?.scrollIntoView({
      block: "start",
      behavior: prefersReducedMotion() ? "instant" : "smooth",
    });
  }, [messages]);

  // "Jump to latest" shows while the end of the conversation is out of view.
  useEffect(() => {
    const end = endRef.current;
    if (!end) return;
    const observer = new IntersectionObserver(([entry]) => setAtEnd(entry.isIntersecting));
    observer.observe(end);
    return () => observer.disconnect();
  }, []);

  function jumpToLatest() {
    endRef.current?.scrollIntoView({
      block: "end",
      behavior: prefersReducedMotion() ? "instant" : "smooth",
    });
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const trimmed = prompt.trim();
    if (trimmed.length === 0 || sendState !== "idle") return;

    setError(null);
    setSendState("sending");
    setPrompt("");

    const optimisticUserMessage: ChatMessage = {
      id: `pending-${Date.now()}`,
      role: "user",
      content: trimmed,
      recommended_artists: null,
      sources: null,
      created_at: new Date().toISOString(),
    };
    pendingScrollRef.current = optimisticUserMessage.id;
    setLiveIds((prev) => addTo(prev, optimisticUserMessage.id));
    setMessages((prev) => [...prev, optimisticUserMessage]);

    // Sentinel for a new thread until the server says which id it got.
    const streamKey = threadId ?? `new-${optimisticUserMessage.id}`;
    streamingThreadRef.current = streamKey;
    const isCurrent = (key: string) => streamingThreadRef.current === key;
    let currentKey = streamKey;
    let replyId: string | null = null;

    const updateReply = (update: (message: ChatMessage) => ChatMessage) =>
      setMessages((prev) => prev.map((m) => (m.id === replyId ? update(m) : m)));

    const handlers = {
      onThread: (thread: ChatThreadSummary) => {
        if (!isCurrent(currentKey)) return;
        currentKey = thread.id;
        streamingThreadRef.current = thread.id;
        navigate(`/chat/${thread.id}`);
        refreshThreads();
      },
      onMessage: (message: ChatMessage) => {
        if (!isCurrent(currentKey)) return;
        replyId = message.id;
        setLiveIds((prev) => addTo(prev, message.id));
        setMessages((prev) => [...prev, { ...message, recommended_artists: [] }]);
        setSendState("verifying");
      },
      onArtist: (artist: RecommendedArtist) => {
        if (!isCurrent(currentKey)) return;
        updateReply((m) => ({
          ...m,
          recommended_artists: [...(m.recommended_artists ?? []), artist],
        }));
      },
      onPlaylistProposal: (proposal: PlaylistProposal) => {
        if (!isCurrent(currentKey)) return;
        updateReply((m) => ({ ...m, playlist_proposal: proposal }));
      },
      onDone: (message: ChatMessage) => {
        if (!isCurrent(currentKey)) return;
        // Keep the cards in the order they streamed in, so none jump into a new slot now;
        // the saved order (Gemini's) is what a reload shows.
        updateReply((streamed) => {
          const streamedOrder = (streamed.recommended_artists ?? []).map((a) => a.id);
          const final = [...(message.recommended_artists ?? [])].sort(
            (a, b) => streamedOrder.indexOf(a.id) - streamedOrder.indexOf(b.id),
          );
          return { ...message, recommended_artists: final };
        });
      },
    };

    try {
      if (!threadId) {
        await api.streamNewThread(trimmed, handlers);
      } else {
        await api.streamMessage(threadId, trimmed, handlers);
      }
      refreshThreads();
    } catch {
      if (isCurrent(currentKey)) {
        if (replyId === null) {
          setError("Couldn't get a reply. Is the backend running?");
          setMessages((prev) => prev.filter((m) => m.id !== optimisticUserMessage.id));
          setPrompt(trimmed);
        } else {
          // The reply itself was saved; only some artist cards may be missing.
          setError("Couldn't finish finding artists for that reply.");
        }
      }
    } finally {
      if (isCurrent(currentKey)) streamingThreadRef.current = null;
      setSendState("idle");
    }
  }

  async function handleDelete(id: string) {
    await api.deleteThread(id).catch(() => undefined);
    refreshThreads();
    if (id === threadId) navigate("/");
  }

  return (
    <div id="chat-layout">
      <div className={`sidebar-slot${pinned ? " sidebar-slot--pinned" : ""}`}>
      <aside id="chat-sidebar" className={pinned ? "pinned" : undefined}>
        <div className="sidebar-header">
          <Button size="sm" onClick={() => navigate("/")}>
            <Plus size={16} aria-hidden="true" />
            New chat
          </Button>
          <Button
            variant="icon"
            className="pin-button"
            aria-pressed={pinned}
            aria-label={pinned ? "Unpin sidebar" : "Pin sidebar open"}
            title={pinned ? "Unpin sidebar" : "Pin sidebar open"}
            onClick={togglePinned}
          >
            <Pin size={18} aria-hidden="true" />
          </Button>
        </div>
        <nav className="thread-list" aria-label="Conversations">
          {threads.map((thread) => (
            <div key={thread.id} className={`thread-item${thread.id === threadId ? " thread-item--active" : ""}`}>
              <Link to={`/chat/${thread.id}`} aria-current={thread.id === threadId ? "page" : undefined}>
                {thread.title ?? "New chat"}
              </Link>
              <Button
                variant="icon"
                size="sm"
                className="thread-delete"
                aria-label={`Delete "${thread.title ?? "New chat"}"`}
                onClick={() => handleDelete(thread.id)}
              >
                <X size={16} aria-hidden="true" />
              </Button>
            </div>
          ))}
        </nav>
      </aside>
      </div>

      <section id="chat-main">
        {messages.length === 0 && threadLoadState !== "loading" && (
          <div className="hero">
            <DisplayHeading ghost="Discover" eyebrow="AI-powered music discovery">
              Find your next obsession
            </DisplayHeading>
            <p className="tagline">
              Tell Melodia what you love. It learns from your library and finds the artists you
              haven't met yet.
            </p>
            <Equalizer bars={12} className="hero-equalizer" />
            <div className="prompt-pills">
              {DEFAULT_PROMPTS.map((text) => (
                <button
                  key={text}
                  type="button"
                  className="prompt-pill"
                  onClick={() => {
                    setPrompt(text);
                    promptRef.current?.focus();
                  }}
                >
                  {text}
                </button>
              ))}
            </div>
          </div>
        )}

        {threadLoadState === "loading" && messages.length === 0 && (
          <p className="feedback">Loading conversation...</p>
        )}
        {threadLoadState === "error" && (
          <p className="feedback feedback--error">Couldn't load that conversation.</p>
        )}

        {messages.length > 0 && (
          <div className="message-list">
            {messages.map((message) => {
              const live = liveIds.has(message.id);
              return (
              <div
                key={message.id}
                data-message-id={message.id}
                className={`message message--${message.role}${live ? " message--live" : ""}`}
              >
                <p className="message-content">
                  <RevealText text={message.content} animate={live && message.role === "assistant"} />
                </p>
                {message.recommended_artists && message.recommended_artists.length > 0 && (
                  <ul className="artist-grid">
                    {message.recommended_artists.map((artist, index) => (
                      <li key={artist.id} style={{ "--i": index } as CSSProperties}>
                        <ArtistCard
                          id={artist.id}
                          name={artist.name}
                          genres={artist.genres}
                          coverUrl={artist.cover_url}
                          reason={artist.reason}
                          actions={
                            <LibraryButton
                              inLibrary={library.ids.has(artist.id)}
                              onAdd={() => library.add(artist.id)}
                              onRemove={() => library.remove(artist.id)}
                            />
                          }
                        />
                      </li>
                    ))}
                  </ul>
                )}
                {message.playlist_proposal && (
                  <PlaylistProposalCard proposal={message.playlist_proposal} />
                )}
                {message.sources && message.sources.length > 0 && (
                  <div className="message-sources">
                    <span className="message-sources-label">From your library</span>
                    <ul className="source-chips">
                      {message.sources.map((source) => (
                        <li key={source.id}>
                          <Link to={`/artists/${source.id}`} className="source-chip">
                            {source.name}
                            <span className="source-chip-match">
                              {Math.round(source.similarity * 100)}%
                            </span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {sendState === "verifying" && message.id === messages[messages.length - 1].id && (
                  <p className="feedback thinking" role="status">
                    <Equalizer />
                    Finding artists...
                  </p>
                )}
              </div>
              );
            })}
            {sendState === "sending" && (
              <p className="feedback thinking" role="status">
                <Equalizer />
                Melodia is listening...
              </p>
            )}
          </div>
        )}

        {messages.length > 0 && !atEnd && (
          <button type="button" className="jump-to-latest" onClick={jumpToLatest}>
            <ArrowDown size={16} aria-hidden="true" />
            Jump to latest
          </button>
        )}

        {error && <p className="feedback feedback--error">{error}</p>}

        <form ref={formRef} onSubmit={handleSubmit} id="prompt-form" className="card">
          <textarea
            ref={promptRef}
            placeholder="Ask for recommendations, or follow up on what you already got..."
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
            aria-label="Message"
            className="input prompt-input"
            rows={3}
          />
          <Button type="submit" loading={sendState !== "idle"}>
            {sendState !== "idle" ? "Listening..." : (
              <>
                Ask Melodia
                <Send size={16} aria-hidden="true" />
              </>
            )}
          </Button>
        </form>
        <div ref={endRef} aria-hidden="true" />
      </section>
    </div>
  );
}
