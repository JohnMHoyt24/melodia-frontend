import { useState } from "react";
import { ExternalLink, Send } from "lucide-react";
import { api, ApiError, type PlaylistDetail, type SoundiizDestination, type SoundiizLink } from "../lib/api";
import { Button } from "./ui/Button";

const DESTINATIONS: { value: SoundiizDestination | ""; label: string }[] = [
  { value: "spotify", label: "Spotify" },
  { value: "ytmusic", label: "YouTube Music" },
  { value: "applemusicapp", label: "Apple Music" },
  { value: "", label: "Another service" },
];

const DESTINATION_KEY = "melodia.exportDestination";

function savedDestination(): SoundiizDestination | "" {
  try {
    const saved = localStorage.getItem(DESTINATION_KEY);
    return DESTINATIONS.some((d) => d.value === saved) ? (saved as SoundiizDestination | "") : "spotify";
  } catch {
    return "spotify";
  }
}

type SendState =
  | { kind: "idle" }
  | { kind: "sending" }
  | { kind: "ready"; links: SoundiizLink[] }
  | { kind: "error"; message: string };

// A tab opened in the click handler itself: browsers block one opened after an await.
function openPendingTab(): Window | null {
  const tab = window.open("", "_blank");
  if (tab) {
    tab.document.title = "Sending to Soundiiz...";
    tab.document.body.textContent = "Preparing your playlist on Soundiiz...";
  }
  return tab;
}

// Export through Soundiiz: Melodia hands over the tracklist, and the user finishes on
// Soundiiz's page (signs into the service there and confirms). Works with free Spotify
// accounts, unlike direct export.
export function SendToService({ playlist, disabled }: { playlist: PlaylistDetail; disabled?: boolean }) {
  const [destination, setDestination] = useState<SoundiizDestination | "">(savedDestination);
  const [state, setState] = useState<SendState>({ kind: "idle" });

  function choose(value: SoundiizDestination | "") {
    setDestination(value);
    setState({ kind: "idle" });
    try {
      localStorage.setItem(DESTINATION_KEY, value);
    } catch {
      // Not remembered; fine.
    }
  }

  async function send() {
    const tab = openPendingTab();
    setState({ kind: "sending" });
    try {
      const { links } = await api.exportViaSoundiiz(playlist.id, destination || null);
      if (tab && links.length === 1) {
        tab.opener = null;
        tab.location.replace(links[0].url);
      } else {
        // Several parts: the user opens each from the list below.
        tab?.close();
      }
      setState({ kind: "ready", links });
    } catch (err) {
      tab?.close();
      setState({
        kind: "error",
        message:
          err instanceof ApiError && err.code === "soundiiz_busy"
            ? "Soundiiz is busy right now. Try again in a minute."
            : "Couldn't send this playlist to Soundiiz. Try again?",
      });
    }
  }

  const label = DESTINATIONS.find((d) => d.value === destination)?.label ?? "Spotify";
  const serviceName = destination ? label : "your music service";

  return (
    <div className="spotify-export card">
      <div className="spotify-export-text">
        <h2>Send to {serviceName}</h2>
        <p>
          Opens Soundiiz, a free playlist transfer service. Sign in to {serviceName} there and
          confirm, and the playlist is added to your account. Works with free accounts.
        </p>
        {state.kind === "ready" && (
          <div role="status" className="send-to-service-result">
            <p>
              {state.links.length === 1
                ? "Finish on Soundiiz: sign in and confirm the import."
                : `This playlist is sent in ${state.links.length} parts (up to 200 tracks each). Open each one and confirm it:`}
            </p>
            <ul>
              {state.links.map((link) => (
                <li key={link.url}>
                  <a className="spotify-link" href={link.url} target="_blank" rel="noreferrer">
                    {state.links.length === 1 ? "Open Soundiiz" : `Part ${link.part}`} ({link.track_count}{" "}
                    {link.track_count === 1 ? "track" : "tracks"})
                    <ExternalLink size={14} aria-hidden="true" />
                  </a>
                  <span className="send-to-service-expiry">
                    {" "}
                    · works until{" "}
                    {new Date(link.expires_at * 1000).toLocaleString([], {
                      weekday: "short",
                      hour: "numeric",
                      minute: "2-digit",
                    })}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {state.kind === "error" && (
          <p className="feedback--error" role="alert">
            {state.message}
          </p>
        )}
      </div>
      <div className="spotify-export-actions">
        <label className="send-to-service-destination">
          <span className="visually-hidden">Send to</span>
          <select
            className="input"
            value={destination}
            onChange={(event) => choose(event.target.value as SoundiizDestination | "")}
          >
            {DESTINATIONS.map((d) => (
              <option key={d.value} value={d.value}>
                {d.label}
              </option>
            ))}
          </select>
        </label>
        <Button
          onClick={send}
          loading={state.kind === "sending"}
          disabled={disabled || playlist.tracks.length === 0}
        >
          <Send size={16} aria-hidden="true" />
          {state.kind === "sending" ? "Sending..." : `Send to ${destination ? label : "Soundiiz"}`}
        </Button>
      </div>
    </div>
  );
}
