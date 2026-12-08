import { type CSSProperties, type FormEvent, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ExternalLink, ListMusic, Plus, Sparkles } from "lucide-react";
import { BackLink } from "../components/BackLink";
import { Button } from "../components/ui/Button";
import { DisplayHeading } from "../components/ui/DisplayHeading";
import { api, ApiError, type PlaylistSummary } from "../lib/api";

type LoadState = "loading" | "done" | "error";

const SOURCE_LABELS: Record<PlaylistSummary["source"], string | null> = {
  manual: null,
  library: "Built from your library",
  chat: "From chat",
};

export function PlaylistsPage() {
  const navigate = useNavigate();
  const [playlists, setPlaylists] = useState<PlaylistSummary[]>([]);
  const [state, setState] = useState<LoadState>("loading");
  const [name, setName] = useState("");
  const [creating, setCreating] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .listPlaylists()
      .then((found) => {
        setPlaylists(found);
        setState("done");
      })
      .catch(() => setState("error"));
  }, []);

  async function handleCreate(event: FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    setCreating(true);
    setError(null);
    try {
      const playlist = await api.createPlaylist({ name: trimmed });
      navigate(`/playlists/${playlist.id}`);
    } catch {
      setError("Couldn't create that playlist.");
      setCreating(false);
    }
  }

  async function handleGenerate() {
    setGenerating(true);
    setError(null);
    try {
      const accepted = await api.generatePlaylist({
        name: "From my library",
        description: "A few favourites from each artist in your library.",
      });
      // The playlist page follows the job and fills in when it's done.
      navigate(`/playlists/${accepted.playlist_id}`, { state: { buildJob: accepted } });
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 422
          ? "Add some artists to your library first."
          : "Couldn't start building that playlist.",
      );
      setGenerating(false);
    }
  }

  return (
    <section id="playlists">
      <BackLink />
      <div className="hero">
        <DisplayHeading ghost="Playlists" eyebrow="Your mixes">
          Playlists
        </DisplayHeading>
        <p className="tagline">
          Build them by hand, from your library, or by asking Melodia in chat. Then send them
          to Spotify.
        </p>
      </div>

      <div className="playlist-create card">
        <form onSubmit={handleCreate}>
          <input
            className="input"
            placeholder="Name a new playlist"
            aria-label="New playlist name"
            maxLength={100}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <Button type="submit" disabled={!name.trim()} loading={creating}>
            <Plus size={16} aria-hidden="true" />
            Create
          </Button>
        </form>
        <span className="playlist-create-or">or</span>
        <Button variant="secondary" onClick={handleGenerate} loading={generating}>
          <Sparkles size={16} aria-hidden="true" />
          {generating ? "Starting..." : "Build one from my library"}
        </Button>
      </div>
      {error && (
        <p className="feedback feedback--error" role="alert">
          {error}
        </p>
      )}

      {state === "loading" && (
        <p className="feedback" role="status">
          Loading playlists...
        </p>
      )}
      {state === "error" && <p className="feedback feedback--error">Couldn't load your playlists.</p>}
      {state === "done" && playlists.length === 0 && (
        <p className="feedback">
          No playlists yet. Create one above, add songs from any artist's page, or{" "}
          <Link to="/">ask Melodia for one</Link>.
        </p>
      )}

      <ul className="playlist-grid">
        {playlists.map((playlist, index) => (
          <li key={playlist.id} className="library-grid-item--enter" style={{ "--i": index } as CSSProperties}>
            <div className="playlist-card card">
              <Link to={`/playlists/${playlist.id}`} className="playlist-card-link">
                <ListMusic size={22} aria-hidden="true" className="playlist-card-icon" />
                <span className="playlist-card-name">{playlist.name}</span>
              </Link>
              {playlist.description && (
                <p className="playlist-card-description">{playlist.description}</p>
              )}
              <p className="playlist-card-meta">
                {playlist.track_count} {playlist.track_count === 1 ? "track" : "tracks"}
                {SOURCE_LABELS[playlist.source] && ` · ${SOURCE_LABELS[playlist.source]}`}
              </p>
              {playlist.spotify_url && (
                <a
                  className="spotify-link"
                  href={playlist.spotify_url}
                  target="_blank"
                  rel="noreferrer"
                >
                  On Spotify
                  <ExternalLink size={14} aria-hidden="true" />
                </a>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
