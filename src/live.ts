/**
 * The live channel: one Durable Object per workspace, a WebSocket per open tab.
 *
 * Why a Durable Object at all - Cloudflare gives no way to push from a plain
 * Worker. Requests only run when something calls them, so "tell every open tab
 * the moment X changes" needs something that stays addressable. A single DO
 * instance is exactly that, and a single instance is all this app needs: one
 * workspace, six people.
 *
 * Why the **hibernation** API rather than the plain WebSocket API. A DO with a
 * plain socket accrues duration billing for as long as the socket is open, which
 * for a workday-long tab is the whole workday. With hibernation the object is
 * evicted from memory while the sockets stay connected at the edge, so an idle
 * workspace costs nothing - no duration, and no requests either, because nothing
 * polls. Everything needed to serve a connection after eviction is stored on the
 * socket itself with `serializeAttachment`, so the constructor does no work.
 *
 * The protocol is deliberately tiny, because every message is billed:
 *
 *   client → {t:'ping', orderId, stage, view, doc, away}   presence: on a change, else every 30s
 *   client → {t:'typing', doc}                 a key landed on an open sheet
 *   server → {t:'hello', sub}                  who this socket belongs to
 *   server → {t:'sync', rev, seq, sub}         something changed, go fetch it
 *   server → {t:'presence', here:[…]}          who is on which record
 *   server → {t:'typing', sub, name, doc, at}  somebody is writing on it now
 *
 * Typing is the one message that is not stored anywhere: it is a hint with a
 * three-second life, and a tab that misses it has lost nothing that matters -
 * the 409 on save is what actually protects the sheet.
 *
 * Note what the change message does **not** carry: the data. It carries a
 * revision and an event id, and the tab fetches the delta it is missing - the
 * same `/api/delta` the poll uses. Push tells you *when*; the HTTP path tells you
 * *what*. That keeps this file small, keeps the socket frames tiny, and means a
 * tab that missed a message (or was asleep) is repaired by the same code as one
 * that never got one.
 */
import { DurableObject } from 'cloudflare:workers';

export interface LiveEnv {
  LIVE: DurableObjectNamespace;
}

/** Presence entries older than this are treated as stale and dropped. */
const PRESENCE_TTL_MS = 90_000;

/** Keeps a hacked client from filling the tag list. */
const MAX_ORDER_TAGS = 40;

interface Attachment {
  sub: string;
  name: string;
  /** Unvalidated client-supplied hint; only ever used as a grouping key. */
  orderId?: string;
  stage?: string;
  /**
   * The screen this tab has open ("orders", "dashboard", "settings"). A label,
   * never a permission: the devices screen shows it so an admin can see what a
   * quiet tab is doing, and an unknown value is shown as typed.
   */
  view?: string;
  /** The sheet open in the pencil, as `kind:id`. */
  doc?: string;
  /** The tab is open but nobody is looking at it: another tab, or minimised. */
  away?: boolean;
  /** Epoch ms, refreshed by each heartbeat. */
  at: number;
}

interface PresenceEntry {
  sub: string;
  name: string;
  orderId?: string;
  stage?: string;
  view?: string;
  doc?: string;
  away?: boolean;
  at: number;
}

/** Everything a socket needs to know about itself, restored after eviction. */
function readAttachment(ws: WebSocket): Attachment | null {
  try {
    return (ws.deserializeAttachment() as Attachment) || null;
  } catch {
    return null;
  }
}

export class LiveDurableObject extends DurableObject<LiveEnv> {
  /**
   * Deliberately empty. After hibernation the runtime calls this, and anything
   * expensive here would run on every wake - including on every single message.
   * All state lives on the sockets.
   */
  constructor(ctx: DurableObjectState, env: LiveEnv) {
    super(ctx, env);
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    // The Worker posts here when a write lands. Fan out and return; the object
    // can go straight back to sleep.
    if (url.pathname === '/broadcast' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as { rev?: string; seq?: number };
      this.broadcast({ t: 'sync', rev: String(body.rev ?? ''), seq: Number(body.seq ?? 0) });
      return new Response('ok');
    }

    // Only the Worker can call this private Durable Object endpoint. Close all
    // open tabs for accounts whose sign-in was just revoked.
    if (url.pathname === '/revoke' && request.method === 'POST') {
      const body = await request.json().catch(() => ({})) as { subs?: string[] };
      const subs = new Set(Array.isArray(body.subs) ? body.subs : []);
      for (const ws of this.ctx.getWebSockets()) {
        const attachment = readAttachment(ws);
        if (attachment && subs.has(attachment.sub)) {
          try { ws.send(JSON.stringify({ t: 'access_revoked' })); ws.close(1008, 'Access denied'); } catch { /* already closed */ }
        }
      }
      return new Response('ok');
    }

    if (url.pathname === '/presence' && request.method === 'GET') {
      return Response.json({ here: this.presence() });
    }

    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('expected a websocket upgrade', { status: 426 });
    }

    // `/live?sub=…&name=…` - the Worker has already authenticated the cookie and
    // told us who this is, so nothing here is trusted from the query string
    // except as a display label.
    const sub = url.searchParams.get('sub') || '';
    const name = url.searchParams.get('name') || '';
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair) as [WebSocket, WebSocket];

    // `acceptWebSocket` (not `server.accept()`) is what allows hibernation.
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ sub, name, at: Date.now() } satisfies Attachment);

    // Tell the newcomer who they are and who else is around, so a tab that
    // reconnects after a laptop wakes up does not sit on a stale avatar list.
    try {
      server.send(JSON.stringify({ t: 'hello', sub }));
      server.send(JSON.stringify({ t: 'presence', here: this.presence() }));
    } catch {
      /* socket closed between accept and send */
    }
    this.broadcastPresence();

    // A 101 must carry the socket object, and the constructor rejects a bare 101
    // because 101 is outside 200-599 unless `webSocket` is supplied. Worth a
    // comment: the failure is a 500 with a message about status ranges, which
    // reads like a routing problem rather than a handshake one.
    return new Response(null, { status: 101, webSocket: client } as ResponseInit);
  }

  /** A message from one tab. The object wakes for this, then sleeps again. */
  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== 'string' || message.length > 1024) return;
    let msg: any;
    try {
      msg = JSON.parse(message);
    } catch {
      return;
    }
    const current = readAttachment(ws);
    if (!current) return;

    if (msg?.t === 'typing') {
      // Not written to the attachment: typing is a fact about right now, and a
      // tab that wakes up in five minutes should not read "Ravi is typing" from
      // a sheet nobody has touched since. Only the sheet's own id travels, and
      // the person's name comes from the socket, never from the message.
      const doc = typeof msg.doc === 'string' ? msg.doc.slice(0, 80) : '';
      if (doc) {
        this.broadcast({
          t: 'typing', sub: current.sub, name: current.name || '', doc, at: Date.now(),
        });
      }
      return;
    }

    if (msg?.t === 'ping') {
      // Each message is the whole truth about its tab. A field it leaves out is a
      // thing that was closed; keeping the old value said "Ravi is on this order"
      // long after he had left it.
      const next: Attachment = {
        sub: current.sub,
        name: current.name,
        at: Date.now(),
        away: msg.away === true || undefined,
        orderId: typeof msg.orderId === 'string' ? msg.orderId.slice(0, 60) : undefined,
        stage: typeof msg.stage === 'string' ? msg.stage.slice(0, 20) : undefined,
        view: typeof msg.view === 'string' ? msg.view.slice(0, 20) : undefined,
        // The sheet this tab has open in the pencil. A kind and an id, nothing
        // of what is written on it - enough for "Ravi is on this challan too".
        doc: typeof msg.doc === 'string' ? msg.doc.slice(0, 80) : undefined,
      };
      // Persisted with the socket, so presence survives hibernation without a
      // table and without a read on wake.
      ws.serializeAttachment(next);
      this.broadcastPresence();
    }
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    // Acknowledge the close so the browser does not see an abnormal 1006 and
    // sit in its reconnect backoff for a socket that is gone for good.
    if (code >= 1000 && code < 5000 && ![1004, 1005, 1006, 1015].includes(code)) {
      try { ws.close(code, reason); } catch { /* already closing */ }
    } else {
      try { ws.close(); } catch { /* already closing */ }
    }
    this.broadcastPresence(ws);
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    this.broadcastPresence(ws);
  }

  /** Sends one frame to every live socket. */
  private broadcast(payload: unknown): void {
    const text = JSON.stringify(payload);
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(text);
      } catch {
        // A half-open socket raises here; the close handler will clear it.
      }
    }
  }

  /**
   * Who is where, deduped per person.
   *
   * Two tabs of the same account collapse to one entry - showing "Ravi, Ravi"
   * would be noise, and Ravi is one person looking at one thing. The tab in front
   * speaks for him; one in the background only when there is no other.
   *
   * `leaving` is the socket being closed right now. The runtime still lists it
   * while its close handler runs, so counting it told everybody that the person
   * who had just left was here.
   */
  private presence(leaving?: WebSocket): PresenceEntry[] {
    const now = Date.now();
    const bySub = new Map<string, PresenceEntry>();
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === leaving) continue;
      const a = readAttachment(ws);
      if (!a || !a.sub) continue;
      if (now - Number(a.at || 0) > PRESENCE_TTL_MS) continue;
      const prev = bySub.get(a.sub);
      // A tab in front beats one in the background; between equals, the newest.
      if (!prev || (!!a.away === !!prev.away ? Number(a.at) > prev.at : !a.away)) {
        bySub.set(a.sub, {
          sub: a.sub, name: a.name || '', orderId: a.orderId, stage: a.stage,
          view: a.view, doc: a.doc, away: a.away, at: Number(a.at),
        });
      }
    }
    // Presence is a social cue, not a permission: a name and a record id, never
    // anything about what is in the record.
    return [...bySub.values()]
      .slice(0, MAX_ORDER_TAGS)
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  private broadcastPresence(leaving?: WebSocket): void {
    this.broadcast({ t: 'presence', here: this.presence(leaving) });
  }
}
