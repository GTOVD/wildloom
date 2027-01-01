import { useCallback, useEffect, useRef, useState } from "react";
import { HEARTBEAT_MS, RESUME_GRACE_MS, type ArenaView, type Duel, type ExpeditionEvent, type Experiment, type Explorer, type GatherSighting, type IntegrityReviewItem, type Intent, type Journal, type ModerationReportItem, type PackPreview, type RoomSettings, type Sighting, type TeamPreview } from "@wildloom/protocol";
import { decodeReady, decodeRoomSettings, type Ready } from "./ready";
import { inviteCodeFromSearch, normalizeInviteCode } from "./invites";
import { decodeRankedPreview, RANKED_QUEUE_CLOSED, type RankedPreview } from "./RankedQueue";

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

function guestSlot(url: string) {
  return `wildloom.guest.${url}`;
}

function guestKey(url: string) {
  const slot = guestSlot(url);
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

/** Existing key only. Does not mint a new guest. Never put this value in a URL. */
export function peekGuestKey(url: string) {
  try {
    const saved = localStorage.getItem(guestSlot(url));
    if (saved && /^[0-9a-f]{64}$/.test(saved)) return saved;
  } catch { /* storage blocked */ }
  return undefined;
}

/** Drop this host's guest key and recent replay ids. Preferences stay. */
export function forgetLocalGuest(url: string) {
  localStorage.removeItem(guestSlot(url));
  localStorage.removeItem(`wildloom.replays.${url}`);
}

type Frame = Extract<ExpeditionEvent, { t: "frame" }>;
type Invite = Extract<ExpeditionEvent, { t: "invite" }>;
export type ModerationBook = Extract<ExpeditionEvent, { t: "moderation" }>;
const MOD_TAGS = new Set(["modauth", "flags", "reports", "dismiss", "mute", "kick", "ban", "unmute", "unban"]);
const HEX64 = /^[0-9a-f]{64}$/;
const REVIEW_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/;
const REVIEW_KIND = /^[a-z][a-z0-9_]{0,31}$/;

function digestList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((item): item is string => typeof item === "string" && HEX64.test(item));
}

function reviewToken(value: unknown): string | undefined {
  if (typeof value !== "string" || !REVIEW_ID.test(value) || HEX64.test(value)) return;
  return value;
}

function decodeReviews(raw: unknown): IntegrityReviewItem[] {
  if (!Array.isArray(raw)) return [];
  const out: IntegrityReviewItem[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const row = item as Partial<IntegrityReviewItem>;
    const id = reviewToken(row.id);
    const left = reviewToken(row.playerIds?.[0]);
    const right = reviewToken(row.playerIds?.[1]);
    if (!id || seen.has(id) || row.source !== "integrity" || typeof row.kind !== "string" || !REVIEW_KIND.test(row.kind)) continue;
    if (row.status !== "open" || row.disposition !== "review" || !left || !right || left === right) continue;
    const matchIds: string[] = [];
    if (Array.isArray(row.matchIds)) {
      for (const matchId of row.matchIds) {
        const token = reviewToken(matchId);
        if (!token) { matchIds.length = 0; break; }
        matchIds.push(token);
      }
      if (row.matchIds.length && !matchIds.length) continue;
    }
    const reason = typeof row.reason === "string" ? row.reason : "";
    if (HEX64.test(reason) || /[0-9a-f]{64}/i.test(reason)) continue;
    seen.add(id);
    out.push({
      id, source: "integrity", kind: row.kind, status: "open", disposition: "review",
      playerIds: [left, right], matchIds, reason,
      at: typeof row.at === "number" && Number.isFinite(row.at) ? row.at : 0,
    });
  }
  return out;
}

function decodeReports(raw: unknown): ModerationReportItem[] {
  if (!Array.isArray(raw)) return [];
  const out: ModerationReportItem[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const row = item as Partial<ModerationReportItem>;
    const id = reviewToken(row.id);
    if (!id || seen.has(id)) continue;
    if (typeof row.at !== "number" || !Number.isFinite(row.at)) continue;
    if (typeof row.from !== "string" || typeof row.target !== "string") continue;
    if (!HEX64.test(row.from) || !HEX64.test(row.target)) continue;
    seen.add(id);
    out.push({
      id, at: row.at, from: row.from, target: row.target,
      reason: typeof row.reason === "string" ? row.reason : "",
    });
  }
  return out;
}

function decodeModeration(value: unknown): ModerationBook | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const msg = value as { t?: unknown; moderator?: unknown; muted?: unknown; banned?: unknown; reviews?: unknown; reports?: unknown };
  if (msg.t !== "moderation" || msg.moderator !== true) return;
  return {
    t: "moderation", moderator: true, muted: digestList(msg.muted), banned: digestList(msg.banned),
    reviews: decodeReviews(msg.reviews), reports: decodeReports(msg.reports),
  };
}

function decodeFlags(value: unknown): IntegrityReviewItem[] | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const msg = value as { t?: unknown; items?: unknown };
  if (msg.t !== "flags") return;
  return decodeReviews(msg.items);
}

function decodeReportList(value: unknown): ModerationReportItem[] | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const msg = value as { t?: unknown; items?: unknown };
  if (msg.t !== "reports") return;
  return decodeReports(msg.items);
}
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
  // WP0-G: room caps (level + passive slots) from the host's ready payload,
  // updated live when the host changes them.
  const [room, setRoom] = useState<RoomSettings>();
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
  const [moderation, setModeration] = useState<ModerationBook>();
  const [queue, setQueue] = useState<RankedPreview>();
  const scene = useRef<Scene>({ players: [], wilds: [], nodes: [] });
  const modSecret = useRef("");
  const send = useCallback((message: Intent) => {
    if (socket.current?.readyState !== WebSocket.OPEN) return;
    const tagged = message as Intent & { t: string; secret?: string };
    if (tagged.t === "modauth" && typeof tagged.secret === "string") modSecret.current = tagged.secret;
    const payload = MOD_TAGS.has(tagged.t) && !tagged.secret && modSecret.current
      ? { ...tagged, secret: modSecret.current }
      : message;
    socket.current.send(JSON.stringify(payload));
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
    setModeration(undefined);
    setQueue(undefined);
    modSecret.current = "";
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
        if (event.code === 4005) {
          return setError(event.reason || "This guest is banned from this host.");
        }
        if (event.code === 4006) {
          return setError(event.reason || "You were removed from this host.");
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
        if (event.code === 4004) {
          return setError(event.reason || "This guest save was deleted.");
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
            setRoom(ready.room);
            setSaveError("");
            if (!ready.moderator) setModeration(undefined);
            if (ready.moderation && modSecret.current) send({ t: "modauth", secret: modSecret.current });
            if (typeof ready.timeIndex === "number" && Number.isFinite(ready.timeIndex)) {
              scene.current.timeIndex = Math.trunc(ready.timeIndex);
            }
            if (resuming) { setDuel(undefined); setPack(undefined); setLineup(undefined); setQueue(undefined); }
            break;
          }
          case "journal": setJournal(msg.journal); setSaveError(""); break;
          case "roomSettings": {
            const caps = decodeRoomSettings(msg.room);
            if (caps) setRoom(caps);
            break;
          }
          case "retry": setSaveError(msg.line); break;
          case "study": setExample(msg.example); break;
          case "frame":
            applyPresenceFrame(scene.current, msg);
            setFrame(msg);
            break;
          case "duel": setInvite(undefined); setPack(undefined); setLineup(undefined); setLiveWatch(undefined); setQueue(undefined); setDuel(msg.duel); break;
          case "lineup": setInvite(undefined); setLineup(msg.lineup); break;
          case "link": setPrivateLink({ code: msg.code, until: msg.until }); break;
          case "watch": setLiveWatch(msg.duel); break;
          case "pack": setPack(msg.preview); break;
          case "packClear": setPack(undefined); break;
          case "invite": setInvite(msg); break;
          case "notice":
            setNotice(msg.line);
            if (msg.line === RANKED_QUEUE_CLOSED || msg.line === "Left the ranked queue." || msg.line === "You are not in the ranked queue.") {
              setQueue(undefined);
            }
            break;
          case "arena": setArena(msg.arena); break;
          case "queue": {
            const preview = decodeRankedPreview(msg.preview);
            if (preview) setQueue(preview);
            break;
          }
          case "moderation": {
            const book = decodeModeration(parsed);
            if (book) setModeration(book);
            break;
          }
          case "flags": {
            const items = decodeFlags(parsed);
            if (!items) break;
            setModeration(prev => prev ? { ...prev, reviews: items } : prev);
            break;
          }
          case "reports": {
            const items = decodeReportList(parsed);
            if (!items) break;
            setModeration(prev => prev ? { ...prev, reports: items } : prev);
            break;
          }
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
  return { target, join, invitation, example, ready, frame, scene, journal, room, duel, setDuel, pack, setPack, lineup, setLineup, arena, error, send, notice, setNotice, invite, setInvite, saveError, retrySave, privateLink, liveWatch, setLiveWatch, moderation, queue, setQueue };
}
