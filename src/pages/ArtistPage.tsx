import { type CSSProperties, useEffect, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import { BackLink } from "../components/BackLink";
import { CharacteristicBars } from "../components/CharacteristicBars";
import { AutoHeight } from "../components/ui/AutoHeight";
import { Button } from "../components/ui/Button";
import { DisplayHeading } from "../components/ui/DisplayHeading";
import { CoverArt } from "../components/ui/CoverArt";
import { TagList } from "../components/ui/TagList";
import { AddToPlaylist } from "../components/AddToPlaylist";
import { LibraryButton } from "../components/LibraryButton";
import { SimilarArtists } from "../components/SimilarArtists";
import { api, ApiError, type AnalysisStatus, type ArtistDetail } from "../lib/api";
import { JobError, settle } from "../lib/jobs";
import { useLibrary } from "../lib/useLibrary";

type LoadState = "loading" | "done" | "error";
type AlbumsLoadState = "idle" | "loading" | "error";
type AnalysisState = "pending" | "failed";

function TracklistSkeleton() {
  return (
    <div className="tracklist-skeleton" aria-hidden="true">
      {[78, 62, 70, 55].map((width) => (
        <span key={width} className="skeleton skeleton-line" style={{ width: `${width}%` }} />
      ))}
      <span className="visually-hidden">Loading tracklist...</span>
    </div>
  );
}

function AlbumSkeletons({ count }: { count: number }) {
  return (
    <div className="albums" aria-hidden="true">
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="album card">
          <span className="skeleton album-cover" />
          <div className="album-body">
            <span className="skeleton skeleton-line skeleton-line--heading" />
            <TracklistSkeleton />
          </div>
        </div>
      ))}
    </div>
  );
}

export function ArtistPage() {
  const { artistId } = useParams<{ artistId: string }>();
  const library = useLibrary();
  const [artist, setArtist] = useState<ArtistDetail | null>(null);
  const [state, setState] = useState<LoadState>("loading");
  const [albumsState, setAlbumsState] = useState<AlbumsLoadState>("idle");
  const [analysisState, setAnalysisState] = useState<AnalysisState>("pending");
  const [analysisAttempt, setAnalysisAttempt] = useState(0);
  const [albumsProgress, setAlbumsProgress] = useState<string | null>(null);
  const [albumsError, setAlbumsError] = useState<string | null>(null);
  const [tracksLoadedFor, setTracksLoadedFor] = useState<Set<string>>(new Set());
  // Albums whose tracklist has been asked for while on this artist.
  const tracksRequested = useRef<Set<string>>(new Set());
  // Aborted when leaving the artist, so its background-job waits stop and their
  // results don't land on the next artist's page.
  const pageSignal = useRef(new AbortController());

  useEffect(() => {
    if (!artistId) return;
    const controller = new AbortController();
    pageSignal.current = controller;
    tracksRequested.current = new Set();
    setTracksLoadedFor(new Set());
    setAlbumsState("idle");
    setState("loading");
    setAnalysisState("pending");
    api
      .getArtist(artistId)
      .then((found) => {
        if (controller.signal.aborted) return;
        setArtist(found);
        setState("done");
      })
      .catch(() => !controller.signal.aborted && setState("error"));
    return () => controller.abort();
  }, [artistId]);

  // Artists discovered via chat are analyzed in the background (see
  // app/services/analysis_queue.py). For one that hasn't been yet, make sure it's
  // queued and poll until its sound profile is ready.
  const needsAnalysis = artist !== null && artist.characteristics === null;
  useEffect(() => {
    if (!artistId || !needsAnalysis) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    function handleStatus(status: AnalysisStatus["status"]) {
      if (cancelled) return;
      if (status === "done") {
        api.getArtist(artistId!).then((fresh) => {
          if (cancelled) return;
          // Keep albums/tracks already loaded on the page; only take the new profile -
          // plus the album list, which analysis fetches if the page had none yet.
          setArtist((prev) =>
            prev
              ? {
                  ...prev,
                  characteristics: fresh.characteristics,
                  albums: prev.albums.length > 0 ? prev.albums : fresh.albums,
                }
              : fresh,
          );
        });
      } else if (status === "failed") {
        setAnalysisState("failed");
      } else {
        timer = setTimeout(poll, 3000);
      }
    }

    function poll() {
      api
        .analysisStatus(artistId!)
        .then((result) => handleStatus(result.status))
        .catch(() => !cancelled && setAnalysisState("failed"));
    }

    api
      .requestAnalysis(artistId)
      .then((result) => handleStatus(result.status))
      .catch(() => !cancelled && setAnalysisState("failed"));

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [artistId, needsAnalysis, analysisAttempt]);

  function retryAnalysis() {
    setAnalysisState("pending");
    setAnalysisAttempt((n) => n + 1);
  }

  async function loadAlbums() {
    if (!artist) return;
    const id = artist.id;
    const signal = pageSignal.current.signal;
    setAlbumsState("loading");
    setAlbumsProgress(null);
    try {
      // Stored albums come straight back; otherwise a background job fetches them from
      // MusicBrainz and we refetch the artist once it's done.
      const updated = await settle(await api.loadAlbums(id), () => api.getArtist(id), {
        signal,
        onUpdate: (job) => setAlbumsProgress(job.message),
      });
      if (signal.aborted) return;
      // Album titles show immediately; the tracklists effect below fills them in.
      setArtist((prev) =>
        prev
          ? { ...prev, albums: updated.albums, characteristics: updated.characteristics ?? prev.characteristics }
          : updated,
      );
      setAlbumsState("idle");
    } catch (error) {
      if (signal.aborted) return;
      setAlbumsError(
        error instanceof ApiError && error.status === 409
          ? "MusicBrainz has no discography for this artist."
          : error instanceof JobError && error.code === "upstream_timeout"
            ? "MusicBrainz is slow right now. Try again in a minute?"
            : "Couldn't load albums. Try again?",
      );
      setAlbumsState("error");
    }
  }

  // Each album's tracklist is a separate, slower MusicBrainz call (a background job when
  // it isn't stored yet): fetch any missing ones without blocking the page on them.
  // This also picks up albums whose tracks were still loading when the page was left.
  useEffect(() => {
    if (!artist) return;
    const signal = pageSignal.current.signal;
    for (const album of artist.albums) {
      if (album.tracks.length > 0 || tracksRequested.current.has(album.id)) continue;
      tracksRequested.current.add(album.id);
      api
        .loadTracks(album.id)
        .then((started) => settle(started, () => api.getAlbum(album.id), { signal }))
        .then((withTracks) => {
          if (signal.aborted) return;
          setArtist((prev) =>
            prev && {
              ...prev,
              albums: prev.albums.map((a) => (a.id === withTracks.id ? withTracks : a)),
            },
          );
        })
        .catch(() => {
          // No MusicBrainz link (409) or the job failed: show "no tracklist" below.
        })
        .finally(() => {
          if (!signal.aborted) setTracksLoadedFor((prev) => new Set(prev).add(album.id));
        });
    }
  }, [artist]);

  const backLink = <BackLink />;

  if (state === "loading") {
    return (
      <section id="artist" aria-busy="true">
        {backLink}
        <p className="visually-hidden" role="status">
          Loading artist...
        </p>
        {/* Same footprint as the real hero, so the page doesn't reflow when it arrives. */}
        <div className="artist-hero artist-hero--skeleton" aria-hidden="true">
          <span className="skeleton artist-hero-art" />
          <span className="skeleton skeleton-line skeleton-line--title" />
          <span className="skeleton skeleton-line skeleton-line--short" />
        </div>
        <AlbumSkeletons count={2} />
      </section>
    );
  }
  if (state === "error" || !artist) {
    return (
      <section id="artist">
        {backLink}
        <p className="feedback feedback--error">Artist not found.</p>
      </section>
    );
  }

  const genreNames = artist.genres.map((genre) => genre.name);

  return (
    <section id="artist">
      {backLink}
      <div className="hero artist-hero">
        <CoverArt name={artist.name} src={artist.cover_url} className="artist-hero-art" />
        <DisplayHeading eyebrow={genreNames[0]}>{artist.name}</DisplayHeading>
        <TagList tags={genreNames} />
        {library.signedIn && (
          <div className="artist-actions">
            <LibraryButton
              inLibrary={library.ids.has(artist.id)}
              onAdd={() => library.add(artist.id)}
              onRemove={() => library.remove(artist.id)}
            />
          </div>
        )}
      </div>

      {artist.characteristics ? (
        <>
          <CharacteristicBars scores={artist.characteristics} />
          {library.signedIn && (
            // Remounted when the library changes so the strip refetches.
            <SimilarArtists key={`${artist.id}-${library.version}`} artistId={artist.id} />
          )}
        </>
      ) : (
        <div className="load-albums card">
          {analysisState === "pending" ? (
            <p className="feedback">Analyzing this artist's sound profile...</p>
          ) : (
            <>
              <p className="feedback feedback--error">Couldn't analyze this artist.</p>
              <Button onClick={retryAnalysis}>Try again</Button>
            </>
          )}
        </div>
      )}

      {artist.albums.length === 0 && (
        <div className="load-albums card">
          <p>
            This artist was just discovered and hasn't had its discography pulled in
            yet.
          </p>
          <Button onClick={loadAlbums} loading={albumsState === "loading"}>
            {albumsState === "loading" ? "Loading albums..." : "Load albums"}
          </Button>
          {albumsState === "loading" && albumsProgress && (
            <p className="feedback" role="status">
              {albumsProgress}...
            </p>
          )}
          {albumsState === "error" && (
            <p className="feedback feedback--error">{albumsError}</p>
          )}
        </div>
      )}
      {artist.albums.length === 0 && albumsState === "loading" && <AlbumSkeletons count={3} />}

      {artist.albums.length > 0 && (
        <div className="albums">
          {artist.albums.map((album, index) => (
            <div
              key={album.id}
              className="album card album--enter"
              style={{ "--i": Math.min(index, 8) } as CSSProperties}
            >
              <CoverArt name={album.title} src={album.cover_url} className="album-cover" />
              <div className="album-body">
                <div className="album-header">
                  <h2>
                    {album.title}
                    {album.first_release_date && (
                      <span className="album-year">
                        {" "}
                        {album.first_release_date.slice(0, 4)}
                      </span>
                    )}
                  </h2>
                  {library.signedIn && album.tracks.length > 0 && (
                    <AddToPlaylist
                      trackIds={album.tracks.map((track) => track.id)}
                      what={`all of ${album.title}`}
                    />
                  )}
                </div>
                {/* Tracklists arrive one album at a time; growing into place keeps the
                    albums below from lurching down each time one lands. */}
                <AutoHeight>
                  {album.tracks.length > 0 ? (
                    <ol className="tracklist tracklist--enter">
                      {album.tracks.map((track) => (
                        <li key={track.id} className="tracklist-item">
                          <span className="tracklist-title">{track.title}</span>
                          {library.signedIn && (
                            <AddToPlaylist trackIds={[track.id]} what={track.title} compact />
                          )}
                        </li>
                      ))}
                    </ol>
                  ) : tracksLoadedFor.has(album.id) ? (
                    <p className="feedback">No tracklist found for this album.</p>
                  ) : (
                    <TracklistSkeleton />
                  )}
                </AutoHeight>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
