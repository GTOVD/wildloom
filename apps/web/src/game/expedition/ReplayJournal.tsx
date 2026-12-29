"use client";

import { useState } from "react";
import { isSafeReplayId, readRecentReplays } from "./replayView";

export function ReplayJournal({ host, onWatch }: { host: string; onWatch: (id: string) => void }) {
  const [recent] = useState(() => readRecentReplays(host));
  const [pasted, setPasted] = useState("");
  const [invalid, setInvalid] = useState(false);
  return <section className="replay-journal">
    <h3>Replays</h3>
    <p>Watch a finished match from this browser. Viewing never sends battle or movement intents.</p>
    {recent.length ? <ul className="replay-recent">
      {recent.map(id => <li key={id}>
        <button type="button" onClick={() => onWatch(id)}>Watch {id.slice(0, 8)}</button>
      </li>)}
    </ul> : <p>Finish a battle to keep its replay id here.</p>}
    <form onSubmit={event => {
      event.preventDefault();
      const id = pasted.trim();
      if (!isSafeReplayId(id)) { setInvalid(true); return; }
      setInvalid(false);
      onWatch(id);
    }}>
      <label>Replay id<input value={pasted} onChange={event => setPasted(event.target.value)} spellCheck={false} placeholder="Match id"/></label>
      {invalid && <p role="alert">Use the match id from a finished battle.</p>}
      <button type="submit" className="dark">Watch replay</button>
    </form>
  </section>;
}
