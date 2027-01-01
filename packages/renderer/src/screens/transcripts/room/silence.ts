// Hears silence in what plays, from its sound itself: a transcript's gaps hold
// music and a brush on paper too, and most files have none.  The sound is
// tapped, never led through here, so it plays on as it would whatever becomes
// of this, and the tap goes before the volume and the mute.  Chromium decodes
// ahead of what is heard, so a voice that returns is known before it sounds.

/** How often it listens, in ms. */
const EACH_MS = 20;
/** How long it must be quiet before that is silence and not a breath. */
const PAUSE_MS = 500;
/** Quiet is this much of the loudest heard lately, as a lesson's own room is never still. */
const QUIET = 0.05;
/** And nothing above this is, however loud the rest. */
const LEAST = 0.002;
/** How much of the loudest is left after each look: half in some 30 s, so a quiet speaker after a loud one is heard. */
const FADES = 0.9995;

type Tapped = HTMLVideoElement & { captureStream?: () => MediaStream };
/** Whether this browser lets a page tap what it plays: Chromium does, as the app's window is, and Safari doesn't. */
export const hearsSilence = (): boolean =>
  typeof AudioContext !== "undefined" && "captureStream" in HTMLVideoElement.prototype;

/** Listens to `video` until stopped; `tell` is told as silence begins and as it ends. */
export const listen = (video: HTMLVideoElement, tell: (silent: boolean) => void): (() => void) => {
  const off = new AbortController();
  const context = new AudioContext();
  const ear = context.createAnalyser();
  ear.fftSize = 1024;
  const wave = new Float32Array(ear.fftSize);
  let tap: MediaStreamAudioSourceNode | undefined;
  let loudest = 0;
  let quietFor = 0;
  let silent = false;
  const says = (is: boolean) => {
    if (is === silent) return;
    silent = is;
    tell(is);
  };
  const hear = () => {
    tap?.disconnect();
    tap = undefined;
    loudest = 0;
    says(false);
    try {
      const sound = (video as Tapped).captureStream?.().getAudioTracks() ?? [];
      if (sound.length === 0) return;
      tap = context.createMediaStreamSource(new MediaStream(sound));
      tap.connect(ear);
    } catch {
      // Not to be tapped: it plays on, with its silence.
    }
  };
  const look = () => {
    // Before anything was heard, no sound means that nothing is known.
    if (tap === undefined || video.paused || context.state !== "running") return;
    ear.getFloatTimeDomainData(wave);
    let sum = 0;
    for (const v of wave) sum += v * v;
    const now = Math.sqrt(sum / wave.length);
    loudest = Math.max(now, loudest * FADES);
    const quiet = loudest > LEAST && now < Math.max(LEAST, loudest * QUIET);
    quietFor = quiet ? quietFor + EACH_MS : 0;
    says(quietFor >= PAUSE_MS);
  };
  const { signal } = off;
  // Its sound is there once it has data, and anew with each file.
  video.addEventListener("loadeddata", hear, { signal });
  video.addEventListener("playing", () => void context.resume().catch(() => {}), { signal });
  for (const e of ["seeking", "pause", "ended"])
    video.addEventListener(e, () => ((quietFor = 0), says(false)), { signal });
  if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) hear();
  void context.resume().catch(() => {});
  const each = setInterval(look, EACH_MS);
  signal.addEventListener("abort", () => {
    clearInterval(each);
    tap?.disconnect();
    says(false);
    void context.close().catch(() => {});
  });
  return () => off.abort();
};
