import { supabase } from "./supabase";

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? "http://localhost:8000";

// A non-2xx response. `code` is the backend's machine-readable reason where it gives one
// (e.g. "upstream_timeout", "queue_unavailable"); see app/core/http.py.
export class ApiError extends Error {
  readonly status: number;
  readonly code: string | null;

  constructor(status: number, code: string | null, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function toApiError(response: Response, method: string, path: string): Promise<ApiError> {
  let code: string | null = null;
  let message = `${method} ${path} failed: ${response.status}`;
  try {
    const body = await response.json();
    if (typeof body?.code === "string") code = body.code;
    if (typeof body?.message === "string") message = body.message;
    else if (typeof body?.detail === "string") message = body.detail;
  } catch {
    // Not JSON; keep the generic message.
  }
  return new ApiError(response.status, code, message);
}

async function send(path: string, init?: RequestInit): Promise<Response> {
  const response = await fetch(`${API_BASE_URL}${path}`, init);
  if (!response.ok) throw await toApiError(response, init?.method ?? "GET", path);
  return response;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await send(path, init);
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

async function accessToken(): Promise<string | null> {
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}

function withToken(init: RequestInit | undefined, token: string): RequestInit {
  return { ...init, headers: { ...(init?.headers ?? {}), Authorization: `Bearer ${token}` } };
}

async function authedRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const token = await accessToken();
  if (!token) throw new Error("Not signed in");
  return request<T>(path, withToken(init, token));
}

// For endpoints that work signed out but attribute the work to the user when signed in
// (so its background job shows up on their job stream).
async function optionallyAuthedRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const token = await accessToken();
  return request<T>(path, token ? withToken(init, token) : init);
}

export type JobStatus = "queued" | "running" | "succeeded" | "failed";

// The 202 body of an endpoint that moved its work to a background job.
export interface JobAccepted {
  job_id: string;
  kind: string;
  status: JobStatus;
}

export interface Job {
  id: string;
  kind: string;
  status: JobStatus;
  progress: number;
  message: string | null;
  // On success, the task's result; on failure, { code } (e.g. "not_found").
  result: Record<string, unknown> | null;
  error: string | null;
  created_at: string;
  updated_at: string;
}

// Either the data straight away (it was already stored: 200) or a job to wait on (202);
// see waitForJob in ./jobs.
export type Started<T> = { data: T; job?: undefined } | { job: JobAccepted; data?: undefined };

async function startJob<T>(path: string): Promise<Started<T>> {
  const token = await accessToken();
  const init: RequestInit = { method: "POST" };
  const response = await send(path, token ? withToken(init, token) : init);
  const body = await response.json();
  return response.status === 202 ? { job: body as JobAccepted } : { data: body as T };
}

// Reads a Server-Sent Events body, calling onEvent per event. Comment frames (the job
// stream's heartbeats) carry no data and are skipped.
async function readEvents(
  body: NonNullable<Response["body"]>,
  onEvent: (event: string, data: string) => void,
): Promise<void> {
  const reader = body.pipeThrough(new TextDecoderStream()).getReader();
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
      let data = "";
      for (const line of frame.split("\n")) {
        if (line.startsWith("event: ")) event = line.slice(7);
        else if (line.startsWith("data: ")) data += line.slice(6);
      }
      if (data) onEvent(event, data);
    }
  }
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

export interface PlaylistTrack {
  position: number;
  id: string;
  title: string;
  length_ms: number | null;
  album: { id: string; title: string; cover_url: string | null };
  artist: { id: string; name: string };
  spotify_track_id: string | null;
}

export interface PlaylistSummary {
  id: string;
  name: string;
  description: string | null;
  source: "manual" | "library" | "chat";
  spotify_playlist_id: string | null;
  spotify_url: string | null;
  track_count: number;
  created_at: string;
  updated_at: string;
}

export interface PlaylistDetail extends PlaylistSummary {
  tracks: PlaylistTrack[];
}

// A playlist Melodia drafted in chat, not saved until the user saves it. Its tracks are
// drawn from the user's library; artist_ids also lists library artists whose
// tracklists aren't loaded yet (generatePlaylist can fetch those).
export interface PlaylistProposal {
  name: string;
  description: string | null;
  source: "chat";
  track_ids: string[];
  artist_ids: string[];
  tracks: PlaylistTrack[];
}

export interface PlaylistGenerateAccepted extends JobAccepted {
  playlist_id: string;
}

// Result of a succeeded Spotify export job.
export interface SpotifyExportResult {
  spotify_playlist_id: string;
  spotify_url: string;
  matched: number;
  // Melodia track ids Spotify had no match for.
  unmatched: string[];
}

// Soundiiz's names for the services it can write to; null lets the user pick there.
export type SoundiizDestination = "spotify" | "ytmusic" | "applemusicapp";

export interface SoundiizLink {
  part: number;
  // Soundiiz's import page: the user signs into the service there and confirms.
  url: string;
  // Unix seconds (links last 24 hours).
  expires_at: number;
  track_count: number;
}

export interface SpotifyStatus {
  // False until the server has Spotify app credentials.
  configured: boolean;
  connected: boolean;
  spotify_user_id: string | null;
  scopes: string[];
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  recommended_artists: RecommendedArtist[] | null;
  // Library artists retrieved as context for this reply (RAG); null when none.
  sources: ChatSource[] | null;
  // Set when the user asked for a playlist in this turn.
  playlist_proposal?: PlaylistProposal | null;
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
  // A drafted playlist, when the user asked for one (just before onDone).
  onPlaylistProposal?: (proposal: PlaylistProposal) => void;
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
  const token = await accessToken();
  if (!token) throw new Error("Not signed in");

  const response = await send(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ message }),
  });
  if (!response.body) throw new Error(`POST ${path} returned no body`);

  await readEvents(response.body, (event, data) => {
    const parsed = JSON.parse(data);
    if (event === "thread") handlers.onThread?.(parsed);
    else if (event === "message") handlers.onMessage(parsed);
    else if (event === "artist") handlers.onArtist(parsed);
    else if (event === "playlist_proposal") handlers.onPlaylistProposal?.(parsed);
    else if (event === "done") handlers.onDone(parsed);
    else if (event === "error") {
      throw new Error(parsed.message ?? parsed.detail ?? "Chat turn failed");
    }
  });
}

// Every progress update to the signed-in user's jobs, until the signal aborts or the
// connection drops (the promise then settles). onOpen fires once the stream is live.
async function streamJobs(
  onJob: (job: Job) => void,
  signal: AbortSignal,
  onOpen?: () => void,
): Promise<void> {
  const token = await accessToken();
  if (!token) throw new Error("Not signed in");
  const response = await send("/jobs/stream", withToken({ signal }, token));
  if (!response.body) throw new Error("GET /jobs/stream returned no body");
  onOpen?.();
  await readEvents(response.body, (event, data) => {
    if (event === "job") onJob(JSON.parse(data) as Job);
  });
}

export const api = {
  health: () => request<HealthStatus>("/health"),
  listArtists: () => request<Artist[]>("/artists"),
  search: (q: string) =>
    request<ArtistSearchResult[]>(`/search?q=${encodeURIComponent(q)}`),
  getArtist: (id: string) => request<ArtistDetail>(`/artists/${id}`),
  getAlbum: (id: string) => request<Album>(`/albums/${id}`),
  // The artist with its albums if they're already stored, else a job that fetches them
  // from MusicBrainz (then refetch with getArtist). Albums arrive without tracks.
  loadAlbums: (artistId: string, limit = 10) =>
    startJob<ArtistDetail>(`/artists/${artistId}/albums?limit=${limit}`),
  // The album with its tracklist if stored, else a job that fetches it (then getAlbum).
  loadTracks: (albumId: string) => startJob<Album>(`/albums/${albumId}/tracks`),
  getJob: (jobId: string) => optionallyAuthedRequest<Job>(`/jobs/${jobId}`),
  streamJobs,
  // Queue background analysis, then poll analysisStatus until "done" (or "failed").
  requestAnalysis: (artistId: string) =>
    optionallyAuthedRequest<AnalysisStatus>(`/artists/${artistId}/analysis`, {
      method: "POST",
    }),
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

  listPlaylists: () => authedRequest<PlaylistSummary[]>("/playlists"),
  getPlaylist: (id: string) => authedRequest<PlaylistDetail>(`/playlists/${id}`),
  createPlaylist: (body: {
    name: string;
    description?: string | null;
    source?: PlaylistSummary["source"];
    track_ids?: string[];
  }) => authedRequest<PlaylistDetail>("/playlists", jsonBody("POST", body)),
  // Rename, and/or reorder: track_ids is the playlist's current tracks in a new order.
  updatePlaylist: (
    id: string,
    body: { name?: string; description?: string | null; track_ids?: string[] },
  ) => authedRequest<PlaylistDetail>(`/playlists/${id}`, jsonBody("PATCH", body)),
  deletePlaylist: (id: string) =>
    authedRequest<void>(`/playlists/${id}`, { method: "DELETE" }),
  // Appends; tracks already on the playlist are skipped.
  addToPlaylist: (id: string, trackIds: string[]) =>
    authedRequest<PlaylistDetail>(`/playlists/${id}/tracks`, jsonBody("POST", { track_ids: trackIds })),
  removeFromPlaylist: (id: string, trackId: string) =>
    authedRequest<PlaylistDetail>(`/playlists/${id}/tracks/${trackId}`, { method: "DELETE" }),
  // The playlist exists (empty) at once; it fills in when the job succeeds.
  generatePlaylist: (body: {
    name: string;
    description?: string | null;
    artist_ids?: string[];
    tracks_per_artist?: number;
  }) => authedRequest<PlaylistGenerateAccepted>("/playlists/generate", jsonBody("POST", body)),
  // One import link per 200 tracks; nothing is written until the user confirms there.
  exportViaSoundiiz: (id: string, destination: SoundiizDestination | null) =>
    authedRequest<{ links: SoundiizLink[]; track_count: number }>(
      `/playlists/${id}/export/soundiiz`,
      jsonBody("POST", { destination }),
    ),
  // Direct export (needs Premium on the Spotify app's owner). Wait for the job; its
  // result is a SpotifyExportResult.
  exportToSpotify: (id: string) =>
    authedRequest<JobAccepted>(`/playlists/${id}/export/spotify`, { method: "POST" }),

  spotifyStatus: () => authedRequest<SpotifyStatus>("/spotify/status"),
  // Where to send the browser to connect Spotify; it comes back to /profile.
  spotifyLoginUrl: () => authedRequest<{ authorize_url: string }>("/spotify/login"),
  disconnectSpotify: () => authedRequest<void>("/spotify", { method: "DELETE" }),
};

function jsonBody(method: string, body: unknown): RequestInit {
  return { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}
