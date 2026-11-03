import { type CSSProperties, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { ArtistCard } from "../components/ui/ArtistCard";
import { Button } from "../components/ui/Button";
import { DisplayHeading } from "../components/ui/DisplayHeading";
import { api, type LibraryArtist } from "../lib/api";

// "loading": nothing shown yet; "more": some shown, later pages still arriving.
type LoadState = "loading" | "more" | "done" | "error";

const PAGE_SIZE = 12;

function SkeletonTiles({ count }: { count: number }) {
  return (
    <>
      {Array.from({ length: count }, (_, index) => (
        <li key={`skeleton-${index}`} aria-hidden="true">
          <div className="artist-card artist-card--tile card">
            <span className="skeleton artist-card-art skeleton-square" />
            <span className="skeleton skeleton-line" />
            <span className="skeleton skeleton-line skeleton-line--short" />
          </div>
        </li>
      ))}
    </>
  );
}

export function LibraryPage() {
  const [artists, setArtists] = useState<LibraryArtist[]>([]);
  const [state, setState] = useState<LoadState>("loading");
  // Removals made while later pages are still loading. Each one shrinks the server-side
  // list too, so the next page's offset steps back by one to avoid skipping an artist.
  const removedCount = useRef(0);

  useEffect(() => {
    let cancelled = false;

    // Show each page as soon as it lands, then fetch the next, until a short page.
    async function loadPages() {
      let fetched = 0;
      for (;;) {
        const page = await api.listLibrary(fetched - removedCount.current, PAGE_SIZE);
        if (cancelled) return;
        fetched += page.length;
        setArtists((prev) => {
          const seen = new Set(prev.map((artist) => artist.id));
          return [...prev, ...page.filter((artist) => !seen.has(artist.id))];
        });
        if (page.length < PAGE_SIZE) {
          setState("done");
          return;
        }
        setState("more");
      }
    }

    loadPages().catch(() => {
      if (!cancelled) setState((prev) => (prev === "loading" ? "error" : "done"));
    });
    return () => {
      cancelled = true;
    };
  }, []);

  async function remove(artistId: string) {
    const removed = await api.removeFromLibrary(artistId).then(
      () => true,
      () => false,
    );
    if (removed) removedCount.current += 1;
    setArtists((prev) => prev.filter((artist) => artist.id !== artistId));
  }

  return (
    <section id="library">
      <Link to="/" className="back-link">
        <ArrowLeft size={16} aria-hidden="true" />
        Back to Melodia
      </Link>
      <div className="hero">
        <DisplayHeading ghost="Library" eyebrow="Your collection">
          My library
        </DisplayHeading>
        <p className="tagline">Artists you've saved. They shape your recommendations.</p>
      </div>

      {(state === "loading" || state === "more") && (
        <p className="visually-hidden" role="status">
          Loading your library...
        </p>
      )}
      {state === "error" && (
        <p className="feedback feedback--error">Couldn't load your library.</p>
      )}
      {state === "done" && artists.length === 0 && (
        <p className="feedback">
          Nothing here yet. <Link to="/">Ask for recommendations</Link> and add the ones you
          like.
        </p>
      )}

      <ul className="library-grid" aria-busy={state === "loading" || state === "more"}>
        {artists.map((artist, index) => (
          <li
            key={artist.id}
            className="library-grid-item--enter"
            // Stagger within each page, so a later page rises in like the first did.
            style={{ "--i": index % PAGE_SIZE } as CSSProperties}
          >
            <ArtistCard
              id={artist.id}
              name={artist.name}
              genres={artist.genres}
              coverUrl={artist.cover_url}
              layout="tile"
              meta={`Added ${new Date(artist.added_at).toLocaleDateString()}`}
              actions={
                <Button
                  variant="secondary"
                  size="sm"
                  aria-label={`Remove ${artist.name} from library`}
                  onClick={() => remove(artist.id)}
                >
                  Remove
                </Button>
              }
            />
          </li>
        ))}
        {/* Placeholders where the next cards will land: a full page at first, then a
            short row while later pages load. */}
        {state === "loading" && <SkeletonTiles count={8} />}
        {state === "more" && <SkeletonTiles count={4} />}
      </ul>
    </section>
  );
}
