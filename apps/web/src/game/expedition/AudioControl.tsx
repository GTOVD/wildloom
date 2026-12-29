"use client";

import type { Duel } from "@wildloom/protocol";
import { useFieldAudio } from "./audio";

export function AudioControl({ playing, x, y, water, duel }: {
  playing: boolean; x?: number; y?: number; water?: boolean; duel?: Duel;
}) {
  const { mute, volume, cue, setMuted, setVolume, unlockFromGesture } = useFieldAudio({
    playing, x, y, water, duel,
  });
  return <>
    <div className="audio dark">
      <button type="button" aria-pressed={!mute} onClick={() => { void setMuted(!mute); }}>
        {mute ? "Muted" : "Sound"}
      </button>
      <label>
        Volume
        <input
          type="range" min={0} max={1} step={0.05} value={volume}
          aria-label="Volume" disabled={mute}
          onPointerDown={() => { void unlockFromGesture(); }}
          onChange={e => { void setVolume(e.target.valueAsNumber); }}
        />
      </label>
    </div>
    {cue && <div className="audio-cue dark" role="status">{cue}</div>}
  </>;
}
