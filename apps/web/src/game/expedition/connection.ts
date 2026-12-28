import { useCallback, useEffect, useRef, useState } from "react";
import { HEARTBEAT_MS, RESUME_GRACE_MS, type Duel, type ExpeditionEvent, type Experiment, type Explorer, type Intent, type Journal, type Sighting } from "@wildloom/protocol";
import { decodeReady, type Ready } from "./ready";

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

type Frame = Extract<ExpeditionEvent, { t: "frame" }>;
type Invite = Extract<ExpeditionEvent, { t: "invite" }>;
export type Scene = { players: Explorer[]; wilds: Sighting[] };

export function useExpedition() {
  const socket = useRef<WebSocket>();
  const [target, setTarget] = useState<{ url: string }>();
  const [ready, setReady] = useState<Ready>();
  const [journal, setJournal] = useState<Journal>();
  const [frame, setFrame] = useState<Frame>();
  const [duel, setDuel] = useState<Duel>();
  const [example, setExample] = useState<Experiment>();
  const [invitation, setInvitation] = useState("");
  const [invite, setInvite] = useState<Invite>();
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const scene = useRef<Scene>({ players: [], wilds: [] });
  const send = useCallback((message: Intent) => {
    if (socket.current?.readyState === WebSocket.OPEN) socket.current.send(JSON.stringify(message));
  }, []);

  useEffect(() => {
    try {
      const world = new URLSearchParams(location.search).get("world");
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
    setExample(undefined);
    setJournal(undefined);
    setInvite(undefined);
    setError("");
    scene.current = { players: [], wilds: [] };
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
            joined = true;
            droppedAt = 0;
            window.clearTimeout(timeout);
            localStorage.setItem("wildloom.host", url);
            setReady(ready);
            setJournal(ready.journal);
            break;
          }
          case "journal": setJournal(msg.journal); break;
          case "study": setExample(msg.example); break;
          case "frame":
            scene.current.players = msg.players;
            if (msg.wilds) scene.current.wilds = msg.wilds;
            setFrame(msg);
            break;
          case "duel": setInvite(undefined); setDuel(msg.duel); break;
          case "invite": setInvite(msg); break;
          case "notice": setNotice(msg.line); break;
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
  return { target, join, invitation, example, ready, frame, scene, journal, duel, setDuel, error, send, notice, setNotice, invite, setInvite };
}
