import { type CSSProperties, useEffect, useState } from "react";
import { api, type SimilarArtist } from "../lib/api";
import { ArtistCard } from "./ui/ArtistCard";

type LoadState = "loading" | "done" | "error";

export function SimilarArtists({ artistId }: { artistId: string }) {
  const [artists, setArtists] = useState<SimilarArtist[]>([]);
  const [state, setState] = useState<LoadState>("loading");

  // Mounted with key={artistId} by the page, so state starts fresh per artist.
  useEffect(() => {
    api
      .similarInLibrary(artistId)
      .then((found) => {
        setArtists(found);
        setState("done");
      })
      .catch(() => setState("error"));
  }, [artistId]);

  if (state === "loading") {
    return (
      <div className="similar-artists" aria-busy="true">
        <h2>Similar in your library</h2>
        <p className="visually-hidden" role="status">
          Finding similar artists...
        </p>
        <ul className="similar-strip" aria-hidden="true">
          {[0, 1, 2].map((index) => (
            <li key={index}>
              <div className="artist-card artist-card--tile card">
                <span className="skeleton artist-card-art skeleton-square" />
                <span className="skeleton skeleton-line" />
                <span className="skeleton skeleton-line skeleton-line--short" />
              </div>
            </li>
          ))}
        </ul>
      </div>
    );
  }
  if (state === "error") {
    return <p className="feedback feedback--error">Couldn't load similar artists.</p>;
  }
  if (artists.length === 0) {
    return (
      <p className="feedback">
        Nothing similar in your library yet - add more artists to see matches here.
      </p>
    );
  }

  return (
    <div className="similar-artists">
      <h2>Similar in your library</h2>
      <ul className="similar-strip">
        {artists.map((artist, index) => (
          <li key={artist.id} className="similar-strip-item--enter" style={{ "--i": index } as CSSProperties}>
            <ArtistCard
              id={artist.id}
              name={artist.name}
              coverUrl={artist.cover_url}
              layout="tile"
              meta={`${Math.round(artist.similarity * 100)}% match`}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}
