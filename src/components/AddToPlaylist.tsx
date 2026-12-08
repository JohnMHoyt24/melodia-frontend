import { type FormEvent, type KeyboardEvent, useEffect, useRef, useState } from "react";
import { Check, ListMusic, ListPlus, Plus } from "lucide-react";
import { api, type PlaylistSummary } from "../lib/api";
import { Button } from "./ui/Button";

interface Props {
  trackIds: string[];
  // What's being added, for the accessible label: "Wildlife Analysis", "this album".
  what: string;
  // Icon-only trigger (track rows) vs. a labelled one (album headers).
  compact?: boolean;
}

type MenuState = "loading" | "ready" | "error";

// "Add to playlist" menu: the user's playlists, plus a quick "new playlist" field.
export function AddToPlaylist({ trackIds, what, compact = false }: Props) {
  const [open, setOpen] = useState(false);
  const [menuState, setMenuState] = useState<MenuState>("loading");
  const [playlists, setPlaylists] = useState<PlaylistSummary[]>([]);
  const [busy, setBusy] = useState(false);
  const [newName, setNewName] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setMenuState("loading");
    api
      .listPlaylists()
      .then((found) => {
        if (cancelled) return;
        setPlaylists(found);
        setMenuState("ready");
      })
      .catch(() => !cancelled && setMenuState("error"));

    function handlePointerDown(event: MouseEvent) {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", handlePointerDown);
    return () => {
      cancelled = true;
      document.removeEventListener("mousedown", handlePointerDown);
    };
  }, [open]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 2500);
    return () => clearTimeout(timer);
  }, [notice]);

  function close() {
    setOpen(false);
    triggerRef.current?.focus();
  }

  async function run(action: () => Promise<{ name: string }>) {
    setBusy(true);
    try {
      const playlist = await action();
      setNotice(`Added to ${playlist.name}`);
      setNewName("");
      close();
    } catch {
      setNotice("Couldn't add to that playlist");
    } finally {
      setBusy(false);
    }
  }

  function handleCreate(event: FormEvent) {
    event.preventDefault();
    const name = newName.trim();
    if (!name) return;
    run(() => api.createPlaylist({ name, track_ids: trackIds }));
  }

  function handleKeyDown(event: KeyboardEvent) {
    if (event.key === "Escape" && open) {
      event.stopPropagation();
      close();
    }
  }

  const label = `Add ${what} to a playlist`;

  return (
    <div className="add-to-playlist" ref={containerRef} onKeyDown={handleKeyDown}>
      <Button
        ref={triggerRef}
        variant={compact ? "icon" : "secondary"}
        size="sm"
        className={compact ? "add-to-playlist-trigger" : undefined}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={compact ? label : undefined}
        title={compact ? label : undefined}
        onClick={() => setOpen((prev) => !prev)}
      >
        <ListPlus size={16} aria-hidden="true" />
        {!compact && "Add to playlist"}
      </Button>
      {notice && (
        <span className="add-to-playlist-notice" role="status">
          <Check size={14} aria-hidden="true" />
          {notice}
        </span>
      )}
      {open && (
        <div className="add-to-playlist-menu" role="dialog" aria-label={label}>
          {menuState === "loading" && <p className="add-to-playlist-hint">Loading playlists...</p>}
          {menuState === "error" && (
            <p className="add-to-playlist-hint feedback--error">Couldn't load your playlists.</p>
          )}
          {menuState === "ready" && playlists.length > 0 && (
            <ul>
              {playlists.map((playlist) => (
                <li key={playlist.id}>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => run(() => api.addToPlaylist(playlist.id, trackIds))}
                  >
                    <ListMusic size={16} aria-hidden="true" />
                    <span className="add-to-playlist-name">{playlist.name}</span>
                    <span className="add-to-playlist-count">{playlist.track_count}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <form className="add-to-playlist-new" onSubmit={handleCreate}>
            <input
              className="input"
              placeholder="New playlist name"
              aria-label="New playlist name"
              maxLength={100}
              value={newName}
              onChange={(event) => setNewName(event.target.value)}
              autoFocus={menuState === "ready" && playlists.length === 0}
            />
            <Button type="submit" size="sm" disabled={!newName.trim()} loading={busy}>
              <Plus size={16} aria-hidden="true" />
              Create
            </Button>
          </form>
        </div>
      )}
    </div>
  );
}
