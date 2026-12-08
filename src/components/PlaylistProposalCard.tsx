import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ListMusic } from "lucide-react";
import { api, type PlaylistProposal } from "../lib/api";
import { Button } from "./ui/Button";

const PREVIEW_COUNT = 8;

type SaveState = { kind: "idle" } | { kind: "saving" } | { kind: "saved"; id: string } | { kind: "error" };

// A playlist Melodia drafted in a chat reply. Nothing is saved until the user says so.
export function PlaylistProposalCard({ proposal }: { proposal: PlaylistProposal }) {
  const navigate = useNavigate();
  const [save, setSave] = useState<SaveState>({ kind: "idle" });
  const hasTracks = proposal.track_ids.length > 0;
  // No stored tracks yet, but library artists to build from: the server fetches their
  // tracklists in a background job.
  const canBuild = !hasTracks && proposal.artist_ids.length > 0;

  async function handleSave() {
    setSave({ kind: "saving" });
    try {
      if (hasTracks) {
        const playlist = await api.createPlaylist({
          name: proposal.name,
          description: proposal.description,
          source: "chat",
          track_ids: proposal.track_ids,
        });
        setSave({ kind: "saved", id: playlist.id });
      } else {
        const accepted = await api.generatePlaylist({
          name: proposal.name,
          description: proposal.description,
          artist_ids: proposal.artist_ids,
        });
        navigate(`/playlists/${accepted.playlist_id}`, { state: { buildJob: accepted } });
      }
    } catch {
      setSave({ kind: "error" });
    }
  }

  const preview = proposal.tracks.slice(0, PREVIEW_COUNT);
  const more = proposal.tracks.length - preview.length;

  return (
    <div className="playlist-proposal card">
      <div className="playlist-proposal-header">
        <ListMusic size={20} aria-hidden="true" className="playlist-card-icon" />
        <div>
          <span className="message-sources-label">Playlist idea</span>
          <h3>{proposal.name}</h3>
        </div>
      </div>
      {proposal.description && <p className="playlist-card-description">{proposal.description}</p>}

      {preview.length > 0 ? (
        <ol className="playlist-proposal-tracks">
          {preview.map((track) => (
            <li key={track.id}>
              <span className="playlist-track-title">{track.title}</span>
              <span className="playlist-track-sub"> · {track.artist.name}</span>
            </li>
          ))}
          {more > 0 && <li className="playlist-proposal-more">and {more} more</li>}
        </ol>
      ) : canBuild ? (
        <p className="playlist-card-meta">
          These artists' songs haven't been loaded yet. Melodia will fetch them when you build
          it.
        </p>
      ) : (
        <p className="playlist-card-meta">
          Nothing in your library fits yet. Add a few artists and ask again.
        </p>
      )}

      {(hasTracks || canBuild) && (
        <div className="playlist-proposal-actions">
          {save.kind === "saved" ? (
            <Link to={`/playlists/${save.id}`} className="btn btn--secondary btn--sm">
              Saved. Open playlist
            </Link>
          ) : (
            <Button size="sm" onClick={handleSave} loading={save.kind === "saving"}>
              {save.kind === "saving" ? "Saving..." : hasTracks ? "Save playlist" : "Build playlist"}
            </Button>
          )}
          {save.kind === "error" && (
            <span className="feedback--error" role="alert">
              Couldn't save it. Try again?
            </span>
          )}
        </div>
      )}
    </div>
  );
}
