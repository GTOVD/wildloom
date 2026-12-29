import type { Metadata } from "next";
import Link from "next/link";
import { publishedOperator } from "@/lib/operator";
import "./privacy.css";

export const metadata: Metadata = {
  title: "Privacy · Wildloom Expedition",
  description: "How Expedition guest keys, trainer names, saves, replays, and browser storage are handled.",
};

export default function PrivacyPage() {
  const operator = publishedOperator();
  return (
    <main className="privacy-page">
      <p className="privacy-kicker">Wildloom Expedition</p>
      <h1>Privacy notice</h1>
      <p>
        December 29, 2026. This page describes what the current guest game stores
        and how to delete a local key and host save. It is not a completed legal
        privacy review, cookie audit, or children&apos;s-privacy assessment.
        Ranked play stays off.
      </p>
      <p><Link href="/">Back to the game</Link></p>

      <h2>Who this covers</h2>
      <p>
        Expedition guest play does not create an account. You join a trusted host
        with a browser-stored guest key. The person or group who runs that host
        keeps the save files. This project does not name a public operator.
      </p>
      {operator.filled ? (
        <p>
          This host lists {operator.name}, {operator.location}. Contact for
          privacy requests the in-game delete cannot finish: {operator.contact}.
        </p>
      ) : (
        <p>
          This host has not published an operator name, location, and contact.
          A public host must fill those placeholders in the hosting notes before
          offering the game beyond local or trusted-friend play. Until then,
          requests the in-game delete cannot finish have no listed contact.
        </p>
      )}
      <p>
        Classic routes can use Auth.js, Google sign-in, and a database when those
        services are configured. Guest Expedition does not need them.
      </p>

      <h2>Guest key in this browser</h2>
      <p>
        On first join, the browser creates a 64-character guest key and keeps it
        in local storage for that host. The last host address is stored too. The
        key is a bearer secret: anyone who has it can resume that guest on the
        same host. The game never puts the key in a page URL or invite link.
      </p>
      <p>This browser also keeps:</p>
      <ul>
        <li>the guest key for each host</li>
        <li>the last joined host</li>
        <li>recent replay ids</li>
        <li>mute, volume, and reduced-motion preferences</li>
      </ul>
      <p>
        Clearing site data removes these values. Without the guest key, this
        browser cannot reopen the old save. There is no email recovery.
      </p>

      <h2>Trainer name and save on the host</h2>
      <p>
        The host hashes the guest key and stores one save file per digest. The
        save holds the trainer name you typed (up to 18 characters, or Scout),
        level, XP, team, visited habitats, seen species, and other Expedition
        progress. Names are labels. They are not save keys.
      </p>
      <p>
        Nearby players on the same host see public connection ids, trainer names,
        positions, and levels. Optional account linking stores a separate account
        collection. Collections are never merged by trainer name.
      </p>

      <h2>Replays</h2>
      <p>
        Finished matches write a replay that stores trainer names, teams, seed,
        ruleset, actions, and HP. Replays do not store guest keys. Anyone who has
        a replay id can open that log. This browser may remember recent ids.
        The host keeps a private participant index of hashed guest keys so a
        player can later delete a match they played in. That index is not part
        of the public replay.
      </p>

      <h2>Cookies and other storage</h2>
      <p>
        Expedition guest play uses local storage. It does not set its own cookies.
        The site still loads Auth.js session handling on every route. Classic
        sign-in can set session and CSRF cookies on this origin. Loading the game
        may contact Auth.js because that provider is mounted site-wide. Guest
        play does not require a signed-in session.
      </p>
      <p>This is the storage disclosure for the current game. It is not a completed cookie audit.</p>

      <h2>How long data is kept</h2>
      <p>There is no automatic expiry.</p>
      <ul>
        <li>Guest keys stay until you delete them or clear site data.</li>
        <li>Host saves stay until you request deletion or the host operator removes the files.</li>
        <li>Indexed replays stay until a participant deletes them, guest-save deletion erases matches that guest played in, or the host operator removes the files. Older replays without a participant index still need operator removal.</li>
        <li>Host backups, if kept, can retain copies after a live save, replay, or classic account is deleted. A restore can put those copies back. This project does not expire, rotate, or remotely wipe backups. Copies stay until the operator deletes them.</li>
      </ul>

      <h2>How to delete a guest</h2>
      <ol>
        <li>Open the game, then the Server menu.</li>
        <li>Choose Delete this guest save, then confirm.</li>
        <li>The browser sends the guest key to the host in a request body, not in the URL.</li>
        <li>The host drops a live session without rewriting the save, deletes the guest file, removes a matching account binding, and deletes indexed replays that guest played in.</li>
        <li>The browser then deletes the local guest key and recent replay ids for that host.</li>
      </ol>
      <p>
        To delete one replay without deleting the save, enter the match id in
        the Server menu and confirm. The host accepts that request only from a
        recorded participant. The guest key stays in the request body.
      </p>
      <p>
        If the host cannot be reached, the menu can still forget the local key.
        The host save then remains until the host is reachable or the operator
        deletes the file. A later visit creates a new guest.
      </p>

      <h2>How to delete a classic account</h2>
      <p>
        Guest play does not need this path. After classic sign-in, open the
        account lobby, choose Delete account, and confirm. The site deletes the
        Auth.js / Prisma user, sessions, and classic creatures, and asks the
        Expedition host to delete a linked account collection. Guest keys stay.
        Google can still hold its own sign-in grant until you revoke it.
        Backups can still hold copies until the host operator removes them.
      </p>
      <p>
        A signed-in player can also delete only the linked Expedition account
        collection from the Server menu. That does not delete the classic
        sign-in account.
      </p>

      <h2>Children</h2>
      <p>
        Expedition does not ask for age, birth date, or parental consent. There
        is no children&apos;s-privacy program, age gate, or completed
        children&apos;s-privacy review. Trainer names are free text and are
        visible to nearby players. Do not treat this prototype as cleared for
        children.
      </p>

      <h2>What this notice does not settle</h2>
      <p>
        Lawful basis, whether trainer names are personal data on a given host,
        whether a filled operator contact is a real request path, proxy logging,
        backup copies, classic account leftovers, and age gating still need a
        later privacy review. Do not treat this page as that review.
      </p>
    </main>
  );
}
