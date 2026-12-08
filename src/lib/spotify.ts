import { api } from "./api";

// Spotify sends the browser back to /profile after connecting; this remembers which
// page to return to from there (see ProfilePage).
const RETURN_KEY = "melodia.spotifyReturnTo";

export async function connectSpotify(returnTo = window.location.pathname) {
  const { authorize_url } = await api.spotifyLoginUrl();
  try {
    sessionStorage.setItem(RETURN_KEY, returnTo);
  } catch {
    // Storage blocked: the user just lands on their profile instead.
  }
  window.location.assign(authorize_url);
}

// The page that started the connection, once (cleared on read).
export function takeSpotifyReturn(): string | null {
  try {
    const path = sessionStorage.getItem(RETURN_KEY);
    sessionStorage.removeItem(RETURN_KEY);
    // Only same-site paths: never redirect to something stored by another page.
    return path && path.startsWith("/") && !path.startsWith("//") ? path : null;
  } catch {
    return null;
  }
}

const REASONS: Record<string, string> = {
  access_denied: "You cancelled the Spotify connection.",
  invalid_state: "That connection link expired. Please try again.",
  exchange_failed: "Spotify didn't accept the connection. Please try again.",
  // Spotify answered 403: in Development Mode only allowlisted users can use the app,
  // and only while the app's owner has Premium.
  forbidden:
    "Spotify blocked this account. The Spotify app is in development mode, so your Spotify " +
    "account must be added under User Management in the Spotify Developer Dashboard, and " +
    "the account that owns the app needs Spotify Premium.",
  spotify_error: "Spotify had a problem finishing the connection. Please try again.",
};

export function spotifyErrorMessage(reason: string | null): string {
  return (reason && REASONS[reason]) ?? "Couldn't connect Spotify. Please try again.";
}
