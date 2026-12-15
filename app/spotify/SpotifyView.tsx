"use client";

import { useEffect, useRef, useState } from "react";
import { useSpotifyNowPlaying } from "@/lib/hooks";
import { useActiveView, useIdleHold, useNavHidden } from "@/lib/active-view";
import ProgressBar from "./ProgressBar";
import { useDeferredImageUrl } from "./useDeferredImageUrl";
import { useCrossfadeLayers } from "./useCrossfadeLayers";
import styles from "./SpotifyView.module.sass";

// Visual port of SpotifyView.vue. The original used the Spotify Web Playback
// SDK's *name* but not its actual playback features - it only ever polled
// "currently playing" and displayed it (see lib/useSpotifyNowPlaying.ts), so
// this is a straight port, not a stub. Note `get_time()` in the original
// showed the track's total duration, not time remaining - kept as-is here.

// Flip to true locally to see the poll-schedule tick marks on the progress
// bar (see lib/hooks.ts's useSpotifyNowPlaying notches) - a debugging aid,
// not something the deployed kiosk should ever show, so it's a manual
// switch rather than tied to NODE_ENV.
const SHOW_POLL_NOTCHES = false;

function formatDuration(ms: number) {
  const minutes = Math.floor(ms / 60000);
  const seconds = Math.floor((ms % 60000) / 1000);
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

export default function SpotifyView() {
  const { track, progressMs, error, notches } = useSpotifyNowPlaying();
  const { setActiveView } = useActiveView();

  // Views mount once and poll forever in the background regardless of which
  // one is visible (see ViewHost.tsx), so this fires even while some other
  // page is on screen. Only the two edges of a listening session trigger a
  // switch - nothing-playing -> playing goes to Spotify, playing -> nothing
  // goes back home - skipping to the next track mid-session is neither edge,
  // so it's a no-op here; otherwise navigating away to check another page
  // during an ongoing session would just get yanked right back at the next
  // track change. `undefined` (vs. `null`) tracks "haven't seen the first
  // poll yet" so booting the app doesn't itself count as either edge.
  //
  // A failed poll (`error` set, track null) is neither edge: the state is
  // unknown, not stopped - treating it as stopped would yank the screen
  // home on a transient Spotify/token hiccup and straight back on the next
  // good poll. lastTrackId is left untouched so the real edge still fires
  // once polls recover.
  const lastTrackId = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (error) return;
    const id = track?.id ?? null;
    if (lastTrackId.current === null && id !== null) {
      setActiveView("/spotify");
    } else if (lastTrackId.current != null && id === null) {
      setActiveView("/");
    }
    lastTrackId.current = id;
  }, [track?.id, error, setActiveView]);

  // Playing music is meant to stay up unattended - exempt this view from
  // the idle return-to-Home while a track is on (lib/active-view.tsx).
  useIdleHold("/spotify", Boolean(track));

  // With nothing playing this page is just an empty screen - drop it from
  // the nav pill and the swipe order until a track starts (the auto-switch
  // above still brings it up then). Starts hidden, and a failed poll keeps
  // the last known state rather than flickering the icon, for the same
  // "unknown isn't stopped" reason as the auto-switch.
  const [hasTrack, setHasTrack] = useState(false);
  useEffect(() => {
    if (!error) setHasTrack(Boolean(track));
  }, [track, error]);
  useNavHidden("/spotify", !hasTrack);

  const rawArtUrl = track?.album.images[1]?.url ?? track?.album.images[0]?.url;
  // Only fires the crossfade once the new art has actually finished loading
  // (useDeferredImageUrl), then keeps the previous one visible underneath
  // while it fades in instead of swapping straight to it (useCrossfadeLayers).
  const loadedArtUrl = useDeferredImageUrl(rawArtUrl);
  const artLayers = useCrossfadeLayers(loadedArtUrl);

  return (
    <div className={styles.wrapper}>
      <div className={styles.background}>
        {artLayers.map((layer, i) => (
          <div key={layer.key} className={styles.bgImg} style={{ backgroundImage: `url(${layer.url})`, zIndex: i }} />
        ))}
        <div className={styles.backgroundScrim} />
      </div>

      <div className={styles.playerCont}>
        {track ? (
          <div className={styles.track}>
            <div className={styles.poster}>
              {artLayers.map((layer, i) => (
                <img key={layer.key} src={layer.url} alt="" style={{ zIndex: i }} />
              ))}
            </div>

            <div className={styles.header}>
              <div className={styles.title}>
                <h1>{track.name}</h1>
                <h2>{track.artists[0]?.name}</h2>
              </div>

              <div className={styles.headerProg}>
                <div className={styles.times}>
                  <h1>{formatDuration(track.duration_ms)}</h1>
                </div>

                <ProgressBar
                  progressMs={progressMs}
                  durationMs={track.duration_ms}
                  trackId={track.id}
                  notches={SHOW_POLL_NOTCHES ? notches : []}
                />
              </div>
            </div>
          </div>
        ) : error ? (
          <p className={styles.error}>{error}</p>
        ) : (
          <p className={styles.idle}>Nothing playing</p>
        )}
      </div>
    </div>
  );
}
