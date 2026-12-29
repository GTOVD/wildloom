import { useCallback, useEffect, useRef, useState } from "react";
import { HEARTBEAT_MS, RESUME_GRACE_MS, type ArenaView, type Duel, type ExpeditionEvent, type Experiment, type Explorer, type GatherSighting, type Intent, type Journal, type PackPreview, type Sighting, type TeamPreview } from "@wildloom/protocol";
import { decodeReady, type Ready } from "./ready";
import { inviteCodeFromSearch, normalizeInviteCode } from "./invites";

export function endpoint(raw: string) {
  const defaultUrl = process.env.NEXT_PUBLIC_EXPEDITION_URL ||
    (location.protocol === "https:" ? `wss://${location.host}` : `ws://${location.hostname}:2567`);
  const value = raw.trim() || defaultUrl;
  const url = new URL(value.includes("://") ? value : `${location.protocol === "https:" ? "wss" : "ws"}://${value}`);
  if (url.protocol === "https:") url.protocol = "wss:";
  if (url.protocol === "http:") url.protocol = "ws:";
  if (!["ws:", "wss:"].includes(url.protocol) || url.username || url.password ||
    (location.protocol === "https:" && url.protocol !== "wss:")) throw new Error("Invalid game server");
  return `${url.origin}/expedition`;
}

function guestKey(url: string) {
  const slot = `wildloom.guest.${url}`;
  const saved = localStorage.getItem(slot);
  if (saved && /^[0-9a-f]{64}$/.test(saved)) return saved;
  const key = Array.from(crypto.getRandomValues(new Uint8Array(32)), n => n.toString(16).padStart(2, "0")).join("");
  localStorage.setItem(slot, key);
  return key;
}

/** Same per-host guest key used to enter. Never put this value in a URL. */
export function readGuestKey(url: string) {
  return guestKey(url);
}

type Frame = Extract<ExpeditionEvent, { t: "frame" }>;
type Invite = Extract<ExpeditionEvent, { t: "invite" }>;
export type Scene = { players: Explorer[]; wilds: Sighting[]; nodes: GatherSighting[]; timeIndex?: number; guests?: number };

/** Host frames are complete nearby snapshots. Replace the list; never merge.
 * A peer omitted after crossing the interest radius or a region edge must vanish. */
export function applyPresenceFrame(scene: Scene, msg: Frame) {
  const incoming = Array.isArray(msg.players) ? msg.players : [];
  const keep = new Set(incoming.map(player => player.id));
  scene.players = incoming.filter(player => keep.has(player.id));
  if (msg.wilds) scene.wilds = msg.wilds;
  if (msg.nodes) scene.nodes = msg.nodes;
  if (typeof msg.guests === "number" && Number.isFinite(msg.guests)) {
    scene.guests = Math.max(0, Math.trunc(msg.guests));
  }
  // Keep the last host weather index. A missing field is not a
  // cue to invent one from the browser clock.
  if (typeof msg.timeIndex === "number" && Number.isFinite(msg.timeIndex)) {
    scene.timeIndex = Math.trunc(msg.timeIndex);
  }
}

export function useExpedition() {
  const socket = useRef<WebSocket>();
  const [target, setTarget] = useState<{ url: string }>();
  const [ready, setReady] = useState<Ready>();
  const [journal, setJournal] = useState<Journal>();
  const [frame, setFrame] = useState<Frame>();
  const [duel, setDuel] = useState<Duel>();
  const [pack, setPack] = useState<PackPreview>();
  const [lineup, setLineup] = useState<TeamPreview>();
  const [arena, setArena] = useState<ArenaView | null>(null);
  const [example, setExample] = useState<Experiment>();
  const [invitation, setInvitation] = useState("");
  const [invite, setInvite] = useState<Invite>();
  const [privateLink, setPrivateLink] = useState<{ code: string; until: number }>();
  const [liveWatch, setLiveWatch] = useState<Duel>();
  const [pendingInvite, setPendingInvite] = useState("");
  const redeemed = useRef("");
  const [notice, setNotice] = useState("");
  const [saveError, setSaveError] = useState("");
  const [error, setError] = useState("");
  const scene = useRef<Scene>({ players: [], wilds: [], nodes: [] });
  const send = useCallback((message: Intent) => {
    if (socket.current?.readyState === WebSocket.OPEN) socket.current.send(JSON.stringify(message));
  }, []);

  useEffect(() => {
    try {
      const params = new URLSearchParams(location.search);
      const world = params.get("world");
      const inviteCode = inviteCodeFromSearch(location.search);
      if (inviteCode) setPendingInvite(inviteCode);
      if (world) {
        setInvitation(world);
        return;
      }
      setTarget({ url: endpoint(localStorage.getItem("wildloom.host") || "") });
    }
    catch { setError("Allow local storage to keep your guest save."); }
  }, []);

  useEffect(() => {
    if (!target) return;
    const { url } = target;
    setReady(undefined);
    setFrame(undefined);
    setDuel(undefined);
    setPack(undefined);
    setLineup(undefined);
    setArena(null);
    setExample(undefined);
    setJournal(undefined);
    setInvite(undefined);
    setPrivateLink(undefined);
    setLiveWatch(undefined);
    redeemed.current = "";
    setSaveError("");
    setError("");
    scene.current = { players: [], wilds: [], nodes: [] };
    let ws: WebSocket | undefined;
    let key: string;
    try {
      key = guestKey(url);
    } catch {
      setError("Check the server address and allow local storage.");
      return;
    }
    let failure = "";
    let joined = false;
    let beat = 0;
    let timeout = 0;
    let retry = 0;
    let droppedAt = 0;
    let disposed = false;
    const clearTimers = () => {
      window.clearTimeout(timeout);
      window.clearInterval(beat);
      window.clearTimeout(retry);
    };
    const fail = (message: string) => {
      if (failure) return;
      failure = message;
      clearTimers();
      setError(message);
    };
    const open = () => {
      if (disposed) return;
      if (ws) {
        ws.onclose = ws.onmessage = ws.onopen = null;
      }
      let peer: WebSocket;
      try { peer = ws = new WebSocket(url); }
      catch {
        setError("Check the server address and allow local storage.");
        return;
      }
      socket.current = peer;
      timeout = window.setTimeout(() => {
        fail("Host took too long to respond.");
        peer.close(4000, "Host took too long to respond.");
      }, 8000);
      peer.onopen = () => {
        peer.send(JSON.stringify({ t: "enter", key }));
        beat = window.setInterval(() => {
          if (peer.readyState === WebSocket.OPEN) peer.send(JSON.stringify({ t: "heartbeat" }));
        }, HEARTBEAT_MS);
      };
      peer.onclose = event => {
        window.clearTimeout(timeout);
        window.clearInterval(beat);
        if (disposed) return;
        if (failure) return setError(failure);
        if (event.code === 4002) {
          return setError("This host is running an older game server. Restart it, then connect again.");
        }
        if (joined) {
          if (!droppedAt) droppedAt = Date.now();
          if (Date.now() - droppedAt < RESUME_GRACE_MS) {
            retry = window.setTimeout(open, 400);
            return;
          }
        }
        if (event.code === 4001) {
          return setError(event.reason || "This guest is already playing in another tab.");
        }
        if (event.code === 4003) {
          return setError(event.reason || "Connection timed out. Connect again.");
        }
        setError(event.reason || "Could not reach this world. Check the address and try again.");
      };
      peer.onmessage = e => {
        if (typeof e.data !== "string") {
          fail("This host is running an older game server. Restart it, then connect again.");
          return peer.close(4000, "This host needs the Expedition update.");
        }
        let parsed: unknown;
        try { parsed = JSON.parse(e.data); } catch {
          if (!joined) {
            fail("This host sent an unreadable reply. Check the address and try again.");
            peer.close(4000, "Malformed join reply.");
          }
          return;
        }
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          if (!joined) {
            fail("This host sent an unreadable reply. Check the address and try again.");
            peer.close(4000, "Malformed join reply.");
          }
          return;
        }
        const msg = parsed as ExpeditionEvent;
        switch (msg.t) {
          case "ready": {
            const ready = decodeReady(parsed);
            if (!ready) {
              fail("This host sent an incomplete join reply. Restart it, then connect again.");
              return peer.close(4000, "Incomplete join reply.");
            }
            const resuming = joined;
            joined = true;
            droppedAt = 0;
            window.clearTimeout(timeout);
            localStorage.setItem("wildloom.host", url);
            setReady(ready);
            setJournal(ready.journal);
            setSaveError("");
            if (typeof ready.timeIndex === "number" && Number.isFinite(ready.timeIndex)) {
              scene.current.timeIndex = Math.trunc(ready.timeIndex);
            }
            if (resuming) { setDuel(undefined); setPack(undefined); setLineup(undefined); }
            break;
          }
          case "journal": setJournal(msg.journal); setSaveError(""); break;
          case "retry": setSaveError(msg.line); break;
          case "study": setExample(msg.example); break;
          case "frame":
            applyPresenceFrame(scene.current, msg);
            setFrame(msg);
            break;
          case "duel": setInvite(undefined); setPack(undefined); setLineup(undefined); setLiveWatch(undefined); setDuel(msg.duel); break;
          case "lineup": setInvite(undefined); setLineup(msg.lineup); break;
          case "link": setPrivateLink({ code: msg.code, until: msg.until }); break;
          case "watch": setLiveWatch(msg.duel); break;
          case "pack": setPack(msg.preview); break;
          case "packClear": setPack(undefined); break;
          case "invite": setInvite(msg); break;
          case "notice": setNotice(msg.line); break;
          case "arena": setArena(msg.arena); break;
        }
      };
    };
    open();
    return () => {
      disposed = true;
      clearTimers();
      if (!ws) return;
      ws.onclose = ws.onmessage = ws.onopen = null;
      ws.close();
    };
  }, [target]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    if (!invite) return;
    const timer = window.setTimeout(() => setInvite(undefined), 15_000);
    return () => window.clearTimeout(timer);
  }, [invite]);
  const join = (url: string) => {
    if (invitation) {
      history.replaceState(history.state, "", location.pathname);
      setInvitation("");
    }
    setTarget({ url });
  };
  const retrySave = () => send({ t: "retry" });
  useEffect(() => {
    if (!pendingInvite || !ready?.id || !journal?.roster?.length) return;
    if (redeemed.current === pendingInvite) return;
    const code = normalizeInviteCode(pendingInvite);
    if (!code) return;
    redeemed.current = pendingInvite;
    send({ t: "redeem", code });
  }, [pendingInvite, ready?.id, journal?.roster?.length, send]);
  return { target, join, invitation, example, ready, frame, scene, journal, duel, setDuel, pack, setPack, lineup, setLineup, arena, error, send, notice, setNotice, invite, setInvite, saveError, retrySave, privateLink, liveWatch, setLiveWatch };
}
