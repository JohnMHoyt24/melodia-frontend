import { useEffect, useRef, useState } from "react";
import { ExternalLink } from "lucide-react";
import {
  api,
  ApiError,
  type PlaylistDetail,
  type SpotifyExportResult,
  type SpotifyStatus,
} from "../lib/api";
import { JobError, waitForJob } from "../lib/jobs";
import { connectSpotify } from "../lib/spotify";
import { Button } from "./ui/Button";
import { Equalizer } from "./ui/Equalizer";

type ExportState =
  | { kind: "idle" }
  | { kind: "running"; message: string | null }
  | { kind: "done"; result: SpotifyExportResult }
  | { kind: "error"; message: string; reconnect: boolean };

interface Props {
  playlist: PlaylistDetail;
  disabled?: boolean;
  // The playlist after export (now with its spotify_url).
  onExported: (playlist: PlaylistDetail) => void;
  // Track ids Spotify had no match for.
  onUnmatched: (trackIds: Set<string>) => void;
}

// Direct export through Melodia's own Spotify app. Spotify only allows this while the
// app's owner has Premium, so it's off unless VITE_SPOTIFY_DIRECT_EXPORT=true; the
// default export goes through Soundiiz (SendToService).
export function SpotifyExportCard({ playlist, disabled, onExported, onUnmatched }: Props) {
  const [spotify, setSpotify] = useState<SpotifyStatus | null>(null);
  const [exportState, setExportState] = useState<ExportState>({ kind: "idle" });
  const unmounted = useRef(new AbortController());

  useEffect(() => {
    const controller = new AbortController();
    unmounted.current = controller;
    api
      .spotifyStatus()
      .then((status) => !controller.signal.aborted && setSpotify(status))
      .catch(() => undefined);
    return () => controller.abort();
  }, []);

  async function handleExport() {
    const { signal } = unmounted.current;
    setExportState({ kind: "running", message: null });
    try {
      const accepted = await api.exportToSpotify(playlist.id);
      const job = await waitForJob(accepted, {
        signal,
        onUpdate: (update) => setExportState({ kind: "running", message: update.message }),
      });
      const result = job.result as unknown as SpotifyExportResult;
      onUnmatched(new Set(result.unmatched));
      setExportState({ kind: "done", result });
      const refreshed = await api.getPlaylist(playlist.id);
      if (!signal.aborted) onExported(refreshed);
    } catch (err) {
      if (signal.aborted) return;
      const code = err instanceof JobError ? err.code : null;
      const reconnect =
        code === "spotify_reconnect" ||
        code === "spotify_not_connected" ||
        (err instanceof ApiError && err.status === 409);
      setExportState({
        kind: "error",
        reconnect,
        message: reconnect
          ? "Spotify needs to be reconnected before exporting."
          : "Couldn't export to Spotify. Try again?",
      });
    }
  }

  function startConnect() {
    connectSpotify().catch(() =>
      setExportState({ kind: "error", reconnect: true, message: "Couldn't reach Spotify." }),
    );
  }

  const exporting = exportState.kind === "running";

  return (
    <div className="spotify-export card">
      <div className="spotify-export-text">
        <h2>Spotify (direct)</h2>
        {spotify === null ? (
          <p>Checking your Spotify connection...</p>
        ) : !spotify.configured ? (
          <p>Spotify export isn't set up on this server yet.</p>
        ) : !spotify.connected ? (
          <p>Connect your Spotify account to send this playlist there.</p>
        ) : playlist.spotify_url ? (
          <p>Exported before. Exporting again updates the Spotify playlist to match.</p>
        ) : (
          <p>Creates a private playlist on your Spotify account.</p>
        )}
        {exportState.kind === "running" && (
          <p className="thinking" role="status">
            <Equalizer />
            {exportState.message ?? "Matching tracks on Spotify"}...
          </p>
        )}
        {exportState.kind === "done" && (
          <p role="status">
            Matched {exportState.result.matched} of{" "}
            {exportState.result.matched + exportState.result.unmatched.length} tracks
            {exportState.result.unmatched.length > 0 &&
              ". The rest aren't on Spotify, and are marked below"}
            .
          </p>
        )}
        {exportState.kind === "error" && (
          <p className="feedback--error" role="alert">
            {exportState.message}
          </p>
        )}
      </div>
      <div className="spotify-export-actions">
        {spotify?.configured &&
          (spotify.connected && !(exportState.kind === "error" && exportState.reconnect) ? (
            <Button
              onClick={handleExport}
              loading={exporting}
              disabled={playlist.tracks.length === 0 || disabled}
            >
              {exporting
                ? "Exporting..."
                : playlist.spotify_url
                  ? "Update on Spotify"
                  : "Export to Spotify"}
            </Button>
          ) : (
            <Button onClick={startConnect}>
              {spotify.connected ? "Reconnect Spotify" : "Connect Spotify"}
            </Button>
          ))}
        {playlist.spotify_url && (
          <a className="spotify-link" href={playlist.spotify_url} target="_blank" rel="noreferrer">
            Open in Spotify
            <ExternalLink size={14} aria-hidden="true" />
          </a>
        )}
      </div>
    </div>
  );
}
