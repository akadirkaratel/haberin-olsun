import type { Env } from "./env.ts";
import { runMinute } from "./feeds/fetch.ts";
import { runJournalists } from "./feeds/journalists.ts";
import { api } from "./routes/api.ts";
import { runTranslations } from "./translate.ts";

export default {
  fetch: api.fetch,
  async scheduled(event: { scheduledTime: number; cron: string }, env: Env) {
    if (event.cron === "*/2 * * * *") await runJournalists(env, event.scheduledTime);
    else if (event.cron === "1-59/2 * * * *") await runTranslations(env);
    else await runMinute(env, event.scheduledTime);
  },
};
