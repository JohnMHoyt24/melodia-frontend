import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { api, type SpotifyStatus } from "../lib/api";
import { connectSpotify, spotifyErrorMessage, takeSpotifyReturn } from "../lib/spotify";
import { Button } from "./ui/Button";

// Profile's Spotify card. Spotify's OAuth redirect lands on /profile?spotify=...; this
// reports the outcome, then returns to the page that started the connection.
export function SpotifyConnection() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [status, setStatus] = useState<SpotifyStatus | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);

  useEffect(() => {
    api
      .spotifyStatus()
      .then(setStatus)
      .catch(() => setLoadError(true));
  }, []);

  useEffect(() => {
    const outcome = params.get("spotify");
    if (!outcome) return;
    const returnTo = takeSpotifyReturn();
    if (outcome === "connected" && returnTo && returnTo !== "/profile") {
      navigate(returnTo, { replace: true });
      return;
    }
    setMessage(
      outcome === "connected"
        ? { text: "Spotify connected.", error: false }
        : { text: spotifyErrorMessage(params.get("reason")), error: true },
    );
    setParams({}, { replace: true });
  }, [params, setParams, navigate]);

  async function connect() {
    setBusy(true);
    try {
      await connectSpotify("/profile");
    } catch {
      setMessage({ text: "Couldn't reach Spotify. Please try again.", error: true });
      setBusy(false);
    }
  }

  async function disconnect() {
    setBusy(true);
    try {
      await api.disconnectSpotify();
      setStatus((prev) => prev && { ...prev, connected: false, spotify_user_id: null });
      setMessage({ text: "Spotify disconnected.", error: false });
    } catch {
      setMessage({ text: "Couldn't disconnect Spotify.", error: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="spotify-connection card" aria-labelledby="spotify-heading">
      <h2 id="spotify-heading">Spotify</h2>
      {loadError ? (
        <p className="feedback--error">Couldn't check your Spotify connection.</p>
      ) : status === null ? (
        <p>Checking...</p>
      ) : !status.configured ? (
        <p>Spotify export isn't set up on this server yet.</p>
      ) : status.connected ? (
        <>
          <p>
            Connected{status.spotify_user_id ? ` as ${status.spotify_user_id}` : ""}. You can
            export any playlist to your Spotify account.
          </p>
          <Button variant="secondary" size="sm" onClick={disconnect} loading={busy}>
            Disconnect
          </Button>
        </>
      ) : (
        <>
          <p>Connect your Spotify account to export your Melodia playlists there.</p>
          <Button size="sm" onClick={connect} loading={busy}>
            Connect Spotify
          </Button>
        </>
      )}
      {message && (
        <p className={message.error ? "feedback--error" : "feedback"} role={message.error ? "alert" : "status"}>
          {message.text}
        </p>
      )}
    </section>
  );
}
