import type { Env } from "./env.ts";
import { runMinute } from "./feeds/fetch.ts";
import { runJournalists } from "./feeds/journalists.ts";
import { api } from "./routes/api.ts";

export default {
  fetch: api.fetch,
  async scheduled(event: { scheduledTime: number; cron: string }, env: Env) {
    if (event.cron === "*/2 * * * *") await runJournalists(env, event.scheduledTime);
    else await runMinute(env, event.scheduledTime);
  },
};
