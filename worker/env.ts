import type {
  Ai,
  D1Database,
  DurableObjectNamespace,
  RateLimit,
} from "@cloudflare/workers-types";

export interface Env {
  AI: Ai;
  DB: D1Database;
  ROOMS: DurableObjectNamespace;
  SESSION_LIMIT: RateLimit;
  SPEECH_LIMIT: RateLimit;
  PUBLIC_REALTIME_ORIGIN?: string;
}
