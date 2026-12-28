import { useCallback, useEffect, useRef, useState } from "react";
import type { Duel, ExpeditionEvent, Experiment, Explorer, Intent, Journal, Sighting } from "@wildloom/protocol";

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

type Ready = Extract<ExpeditionEvent, { t: "ready" }>;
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
    let ws: WebSocket;
    let key: string;
    try {
      key = guestKey(url);
      ws = new WebSocket(url);
    } catch {
      setError("Check the server address and allow local storage.");
      return;
    }
    socket.current = ws;
    let failure = "";
    const fail = (message: string) => { failure = message; setError(message); };
    const timeout = window.setTimeout(() => ws.close(4000, "Host took too long to respond."), 8000);
    ws.onopen = () => ws.send(JSON.stringify({ t: "enter", key }));
    ws.onclose = event => {
      window.clearTimeout(timeout);
      if (failure) return setError(failure);
      if (event.code === 4002) {
        return setError("This host is running an older game server. Restart it, then connect again.");
      }
      setError(event.reason || "Could not reach this world. Check the address and try again.");
    };
    ws.onmessage = e => {
      if (typeof e.data !== "string") {
        fail("This host is running an older game server. Restart it, then connect again.");
        return ws.close(4000, "This host needs the Expedition update.");
      }
      let msg: ExpeditionEvent;
      try { msg = JSON.parse(e.data); } catch { return; }
      if (!msg) return;
      switch (msg.t) {
        case "ready":
          window.clearTimeout(timeout);
          localStorage.setItem("wildloom.host", url);
          setReady(msg);
          setJournal(msg.journal);
          break;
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
    return () => {
      window.clearTimeout(timeout);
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
