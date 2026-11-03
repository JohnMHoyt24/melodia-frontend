import { supabase } from "./supabase";

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? "http://localhost:8000";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE_URL}${path}`, init);
  if (!response.ok) {
    throw new Error(`${init?.method ?? "GET"} ${path} failed: ${response.status}`);
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

async function authedRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error("Not signed in");

  return request<T>(path, {
    ...init,
    headers: {
      ...(init?.headers ?? {}),
      Authorization: `Bearer ${token}`,
    },
  });
}

export interface HealthStatus {
  status: string;
}

export interface Artist {
  id: string;
  name: string;
  musicbrainz_id: string | null;
  created_at: string;
}

export interface ArtistSearchResult {
  id: string;
  name: string;
  genres: string[];
}

export interface Track {
  id: string;
  title: string;
  track_number: number | null;
  length_ms: number | null;
}

// cover_url fields point at the Cover Art Archive, which 404s for releases without art;
// render them through <CoverArt>, which falls back to generated art.
export interface Album {
  id: string;
  title: string;
  musicbrainz_id: string | null;
  cover_url: string | null;
  primary_type: string | null;
  first_release_date: string | null;
  tracks: Track[];
}

export interface ArtistDetail extends Artist {
  genres: { name: string }[];
  albums: Album[];
  // Null until the artist has been analyzed (see analyzeArtist).
  characteristics: Record<string, number> | null;
  cover_url: string | null;
}

export interface SimilarArtist {
  id: string;
  name: string;
  similarity: number;
  cover_url: string | null;
}

export interface LibraryArtist {
  id: string;
  name: string;
  genres: string[];
  characteristics: Record<string, number> | null;
  added_at: string;
  cover_url: string | null;
}

export interface AnalysisStatus {
  status: "done" | "queued" | "running" | "failed" | "idle";
  error: string | null;
}

export interface RecommendedArtist {
  id: string;
  name: string;
  genres: string[];
  reason: string;
  cover_url: string | null;
}

export interface ChatSource {
  id: string;
  name: string;
  similarity: number;
  cover_url: string | null;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  recommended_artists: RecommendedArtist[] | null;
  // Library artists retrieved as context for this reply (RAG); null when none.
  sources: ChatSource[] | null;
  created_at: string;
}

export interface ChatThreadSummary {
  id: string;
  title: string | null;
  created_at: string;
  updated_at: string;
}

export interface ChatThreadDetail extends ChatThreadSummary {
  messages: ChatMessage[];
}

export interface ChatStreamHandlers {
  // New threads only: the thread now exists (fires just before onMessage).
  onThread?: (thread: ChatThreadSummary) => void;
  // The reply, as soon as Gemini answers; recommended_artists is still null here.
  onMessage: (message: ChatMessage) => void;
  // One per verified suggestion, in the order verification finishes.
  onArtist: (artist: RecommendedArtist) => void;
  // The saved message with its final, ordered recommended_artists.
  onDone: (message: ChatMessage) => void;
}

// Runs one chat turn over Server-Sent Events (see app/api/chat.py). EventSource can't
// POST or send an Authorization header, so this reads the fetch body stream itself.
async function streamTurn(
  path: string,
  message: string,
  handlers: ChatStreamHandlers,
): Promise<void> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error("Not signed in");

  const response = await fetch(`${API_BASE_URL}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ message }),
  });
  if (!response.ok || !response.body) {
    throw new Error(`POST ${path} failed: ${response.status}`);
  }

  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;
    let boundary: number;
    while ((boundary = buffer.indexOf("\n\n")) !== -1) {
      const frame = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      let event = "message";
      let payload = "";
      for (const line of frame.split("\n")) {
        if (line.startsWith("event: ")) event = line.slice(7);
        else if (line.startsWith("data: ")) payload += line.slice(6);
      }
      const parsed = JSON.parse(payload);
      if (event === "thread") handlers.onThread?.(parsed);
      else if (event === "message") handlers.onMessage(parsed);
      else if (event === "artist") handlers.onArtist(parsed);
      else if (event === "done") handlers.onDone(parsed);
      else if (event === "error") throw new Error(parsed.detail ?? "Chat turn failed");
    }
  }
}

export const api = {
  health: () => request<HealthStatus>("/health"),
  listArtists: () => request<Artist[]>("/artists"),
  search: (q: string) =>
    request<ArtistSearchResult[]>(`/search?q=${encodeURIComponent(q)}`),
  getArtist: (id: string) => request<ArtistDetail>(`/artists/${id}`),
  loadAlbums: (artistId: string, limit = 10) =>
    request<ArtistDetail>(`/artists/${artistId}/albums?limit=${limit}`, {
      method: "POST",
    }),
  // Queue background analysis, then poll analysisStatus until "done" (or "failed").
  requestAnalysis: (artistId: string) =>
    request<AnalysisStatus>(`/artists/${artistId}/analysis`, { method: "POST" }),
  analysisStatus: (artistId: string) =>
    request<AnalysisStatus>(`/artists/${artistId}/analysis`),
  // Newest first, one page at a time (the library page shows each page as it arrives).
  listLibrary: (offset = 0, limit = 12) =>
    authedRequest<LibraryArtist[]>(`/library?offset=${offset}&limit=${limit}`),
  // Just the ids - enough for "In library" state on cards elsewhere.
  libraryIds: () => authedRequest<string[]>("/library/ids"),
  addToLibrary: (artistId: string) =>
    authedRequest<LibraryArtist>(`/library/${artistId}`, { method: "PUT" }),
  removeFromLibrary: (artistId: string) =>
    authedRequest<void>(`/library/${artistId}`, { method: "DELETE" }),
  // Artists in the signed-in user's own library most similar to this one.
  similarInLibrary: (artistId: string, limit = 6) =>
    authedRequest<SimilarArtist[]>(`/library/${artistId}/similar?limit=${limit}`),
  loadTracks: (albumId: string) =>
    request<Album>(`/albums/${albumId}/tracks`, { method: "POST" }),
  listThreads: () => authedRequest<ChatThreadSummary[]>("/chat/threads"),
  createThread: (message: string) =>
    authedRequest<ChatThreadDetail>("/chat/threads", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message }),
    }),
  getThread: (threadId: string) =>
    authedRequest<ChatThreadDetail>(`/chat/threads/${threadId}`),
  postMessage: (threadId: string, message: string) =>
    authedRequest<ChatMessage>(`/chat/threads/${threadId}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message }),
    }),
  // Streamed versions of createThread / postMessage: the reply shows before the
  // suggested artists are verified.
  streamNewThread: (message: string, handlers: ChatStreamHandlers) =>
    streamTurn("/chat/threads/stream", message, handlers),
  streamMessage: (threadId: string, message: string, handlers: ChatStreamHandlers) =>
    streamTurn(`/chat/threads/${threadId}/messages/stream`, message, handlers),
  deleteThread: (threadId: string) =>
    authedRequest<void>(`/chat/threads/${threadId}`, { method: "DELETE" }),
};
