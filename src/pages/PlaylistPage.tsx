import { type FormEvent, useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { ArrowDown, ArrowUp, Pencil, Trash2, X } from "lucide-react";
import { BackLink } from "../components/BackLink";
import { SendToService } from "../components/SendToService";
import { SpotifyExportCard } from "../components/SpotifyExportCard";
import { Button } from "../components/ui/Button";
import { CoverArt } from "../components/ui/CoverArt";
import { DisplayHeading } from "../components/ui/DisplayHeading";
import { Equalizer } from "../components/ui/Equalizer";
import { api, ApiError, type PlaylistGenerateAccepted, type PlaylistDetail } from "../lib/api";
import { JobError, waitForJob } from "../lib/jobs";

type LoadState = "loading" | "done" | "missing" | "error";

// Direct export needs Premium on the Spotify app's owner; until then playlists go out
// through Soundiiz (SendToService). Set VITE_SPOTIFY_DIRECT_EXPORT=true to show it.
const DIRECT_SPOTIFY_EXPORT = import.meta.env.VITE_SPOTIFY_DIRECT_EXPORT === "true";

function formatDuration(ms: number | null): string {
  if (!ms) return "";
  const seconds = Math.round(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function totalMinutes(playlist: PlaylistDetail): string | null {
  const ms = playlist.tracks.reduce((sum, track) => sum + (track.length_ms ?? 0), 0);
  return ms > 0 ? `${Math.round(ms / 60000)} min` : null;
}

export function PlaylistPage() {
  const { playlistId } = useParams<{ playlistId: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  // Set when we arrive from "Build one from my library": the job filling this playlist.
  const buildJob = (location.state as { buildJob?: PlaylistGenerateAccepted } | null)?.buildJob ?? null;

  const [playlist, setPlaylist] = useState<PlaylistDetail | null>(null);
  const [state, setState] = useState<LoadState>("loading");
  const [building, setBuilding] = useState<string | null>(buildJob ? "Starting" : null);
  const [editing, setEditing] = useState(false);
  const [nameDraft, setNameDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [unmatched, setUnmatched] = useState<Set<string>>(new Set());
  const pageSignal = useRef(new AbortController());

  useEffect(() => {
    if (!playlistId) return;
    const controller = new AbortController();
    pageSignal.current = controller;
    const { signal } = controller;
    setState("loading");

    api
      .getPlaylist(playlistId)
      .then((found) => {
        if (signal.aborted) return;
        setPlaylist(found);
        setState("done");
      })
      .catch((err) => {
        if (signal.aborted) return;
        setState(err instanceof ApiError && err.status === 404 ? "missing" : "error");
      });

    if (buildJob && buildJob.playlist_id === playlistId) {
      waitForJob(buildJob, { signal, onUpdate: (job) => setBuilding(job.message ?? "Working") })
        .then(() => api.getPlaylist(playlistId))
        .then((filled) => !signal.aborted && setPlaylist(filled))
        .catch((err) => {
          if (signal.aborted) return;
          setError(
            err instanceof JobError
              ? `Couldn't finish building this playlist: ${err.message}`
              : "Couldn't finish building this playlist.",
          );
        })
        .finally(() => !signal.aborted && setBuilding(null));
      // Don't resume the build again on reload/back.
      navigate(location.pathname, { replace: true, state: null });
    }
    return () => controller.abort();
    // buildJob is read once per playlist (its history state is cleared right after).
  }, [playlistId]);

  async function apply(change: () => Promise<PlaylistDetail>, failure: string) {
    setError(null);
    try {
      const updated = await change();
      if (!pageSignal.current.signal.aborted) setPlaylist(updated);
    } catch {
      setError(failure);
    }
  }

  function move(index: number, by: -1 | 1) {
    if (!playlist) return;
    const ids = playlist.tracks.map((track) => track.id);
    const target = index + by;
    if (target < 0 || target >= ids.length) return;
    [ids[index], ids[target]] = [ids[target], ids[index]];
    // Optimistic: swap on screen now, then let the server's answer settle it.
    const previous = playlist;
    const tracks = [...playlist.tracks];
    [tracks[index], tracks[target]] = [tracks[target], tracks[index]];
    setPlaylist({ ...playlist, tracks });
    api
      .updatePlaylist(playlist.id, { track_ids: ids })
      .then((updated) => !pageSignal.current.signal.aborted && setPlaylist(updated))
      .catch(() => {
        setPlaylist(previous);
        setError("Couldn't reorder. Try again?");
      });
  }

  function handleRename(event: FormEvent) {
    event.preventDefault();
    if (!playlist) return;
    const name = nameDraft.trim();
    setEditing(false);
    if (!name || name === playlist.name) return;
    apply(() => api.updatePlaylist(playlist.id, { name }), "Couldn't rename the playlist.");
  }

  async function handleDelete() {
    if (!playlist) return;
    if (!window.confirm(`Delete "${playlist.name}"? This can't be undone.`)) return;
    try {
      await api.deletePlaylist(playlist.id);
      navigate("/playlists");
    } catch {
      setError("Couldn't delete the playlist.");
    }
  }

  if (state === "loading") {
    return (
      <section id="playlist">
        <BackLink />
        <p className="feedback" role="status">
          Loading playlist...
        </p>
      </section>
    );
  }
  if (state !== "done" || !playlist) {
    return (
      <section id="playlist">
        <BackLink />
        <p className="feedback feedback--error">
          {state === "missing" ? "Playlist not found." : "Couldn't load that playlist."}
        </p>
        <Link to="/playlists">All playlists</Link>
      </section>
    );
  }

  const length = totalMinutes(playlist);

  return (
    <section id="playlist">
      <BackLink />
      <div className="hero playlist-hero">
        {editing ? (
          <form className="playlist-rename" onSubmit={handleRename}>
            <input
              className="input"
              aria-label="Playlist name"
              maxLength={100}
              value={nameDraft}
              onChange={(event) => setNameDraft(event.target.value)}
              onKeyDown={(event) => event.key === "Escape" && setEditing(false)}
              autoFocus
            />
            <Button type="submit" size="sm">
              Save
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setEditing(false)}>
              Cancel
            </Button>
          </form>
        ) : (
          <DisplayHeading eyebrow="Playlist">{playlist.name}</DisplayHeading>
        )}
        {playlist.description && <p className="tagline">{playlist.description}</p>}
        <p className="playlist-meta">
          {playlist.tracks.length} {playlist.tracks.length === 1 ? "track" : "tracks"}
          {length && ` · ${length}`}
        </p>
        <div className="playlist-actions">
          {!editing && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setNameDraft(playlist.name);
                setEditing(true);
              }}
            >
              <Pencil size={16} aria-hidden="true" />
              Rename
            </Button>
          )}
          <Button variant="secondary" size="sm" onClick={handleDelete}>
            <Trash2 size={16} aria-hidden="true" />
            Delete
          </Button>
        </div>
      </div>

      <SendToService playlist={playlist} disabled={building !== null} />
      {DIRECT_SPOTIFY_EXPORT && (
        <SpotifyExportCard
          playlist={playlist}
          disabled={building !== null}
          onExported={setPlaylist}
          onUnmatched={setUnmatched}
        />
      )}

      {error && (
        <p className="feedback feedback--error" role="alert">
          {error}
        </p>
      )}
      {building !== null && (
        <p className="feedback thinking" role="status">
          <Equalizer />
          Building your playlist: {building}...
        </p>
      )}
      {building === null && playlist.tracks.length === 0 && (
        <p className="feedback">
          No tracks yet. Open any artist from your <Link to="/library">library</Link> and use
          the playlist buttons on their albums and songs.
        </p>
      )}

      {playlist.tracks.length > 0 && (
        <ol className="playlist-tracks">
          {playlist.tracks.map((track, index) => (
            <li key={track.id} className="playlist-track card">
              <span className="playlist-track-number">{index + 1}</span>
              <CoverArt name={track.album.title} src={track.album.cover_url} className="playlist-track-art" />
              <div className="playlist-track-text">
                <span className="playlist-track-title">
                  {track.title}
                  {unmatched.has(track.id) && (
                    <span className="playlist-track-badge">Not on Spotify</span>
                  )}
                </span>
                <span className="playlist-track-sub">
                  <Link to={`/artists/${track.artist.id}`}>{track.artist.name}</Link>
                  {" · "}
                  {track.album.title}
                </span>
              </div>
              <span className="playlist-track-length">{formatDuration(track.length_ms)}</span>
              <div className="playlist-track-actions">
                <Button
                  variant="icon"
                  size="sm"
                  aria-label={`Move ${track.title} up`}
                  disabled={index === 0}
                  onClick={() => move(index, -1)}
                >
                  <ArrowUp size={16} aria-hidden="true" />
                </Button>
                <Button
                  variant="icon"
                  size="sm"
                  aria-label={`Move ${track.title} down`}
                  disabled={index === playlist.tracks.length - 1}
                  onClick={() => move(index, 1)}
                >
                  <ArrowDown size={16} aria-hidden="true" />
                </Button>
                <Button
                  variant="icon"
                  size="sm"
                  aria-label={`Remove ${track.title}`}
                  onClick={() =>
                    apply(
                      () => api.removeFromPlaylist(playlist.id, track.id),
                      "Couldn't remove that track.",
                    )
                  }
                >
                  <X size={16} aria-hidden="true" />
                </Button>
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
