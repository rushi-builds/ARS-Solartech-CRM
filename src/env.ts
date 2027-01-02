/**
 * The Worker environment: bindings and secrets, in one interface.
 *
 * Extracted from worker.ts so modules split out of the entry file can type
 * their `env` parameter without importing the entry (which would be a cycle).
 * Type-only: this module emits no runtime code.
 */

export interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
  DB: D1Database;
  // One instance per workspace, holding a WebSocket per open tab. Optional so a
  // deployment that predates the binding keeps working on the poll alone.
  LIVE?: DurableObjectNamespace;
  APP_ORIGIN?: string;
  /** The address every link in a mail is built from. Config, not a guess. */
  MAIL_ORIGIN?: string;
  // Optional delivery channels. Without these the outbox still records every
  // alert and the in-app bell keeps working.
  RESEND_API_KEY?: string;
  // ShubhAI panchang key for the Settings calendar (wrangler secret put
  // SHUBH_API_KEY). Absent means the calendar shows holidays only.
  SHUBH_API_KEY?: string;
  NOTIFY_FROM?: string;
  // The private file archive: an Apps Script Web App in front of a Drive account
  // this shop owns. Both halves are set with `wrangler secret put`; with either
  // missing the app stores files locally instead of failing the upload.
  GDRIVE_WEBHOOK_URL?: string;
  GDRIVE_BRIDGE_SECRET?: string;
  /**
   * Optional lock on the one route that exists before anybody can sign in. Set
   * it on a fresh deployment, create the first owner, then remove it.
   */
  BOOTSTRAP_TOKEN?: string;
  // Used only when Settings has no Reply-To of its own. Without an env fallback
  // the secret an operator sets is silently ignored on every briefing.
  REPLY_TO?: string;
  // Overridable so the same Worker can talk to a self-hosted email API or a
  // WhatsApp BSP gateway instead of the public ones, and so the delivery path
  // can be tested against a local mock.
  RESEND_URL?: string;
  WHATSAPP_TOKEN?: string;
  WHATSAPP_PHONE_ID?: string;
  WHATSAPP_URL?: string;
  // Receipts: the token Meta echoes back on the handshake, and the app secret
  // that signs the callbacks. Without both, the endpoint stays closed.
  WHATSAPP_VERIFY_TOKEN?: string;
  WHATSAPP_APP_SECRET?: string;
  // Floating assistant (OpenAI-compatible endpoint).
  OPENAI_API_KEY?: string;
  AI_BASE_URL?: string;
  AI_MODEL?: string;
  // Optional second model for the assistant: on any failure of the primary the
  // Worker retries once here. `AI_MODEL1` is honoured too so an older dashboard
  // value can act as the fallback without a redeploy.
  AI_FALLBACK_MODEL?: string;
  AI_MODEL1?: string;
  /**
   * The model a greeting or a four-word question goes to.
   *
   * Separate from `AI_MODEL` because speed and depth are different jobs: a
   * greeting should answer before the person lifts their finger off the Enter
   * key, and a "where is the Sunrise order" needs the model that can read the
   * board. On a provider that does not know this name the request fails over to
   * `AI_MODEL`, so setting it is safe anywhere.
   */
  AI_MODEL_FAST?: string;
  // Optional: the account that always stays owner (see db.rootAdminEmail).
  ROOT_ADMIN_EMAIL?: string;
  // Optional: bind a bucket and attachments are stored there instead of D1.
  FILES?: R2Bucket;
}
