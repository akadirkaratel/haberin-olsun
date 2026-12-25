import type { Env } from "./env.ts";
import { runMinute } from "./feeds/fetch.ts";
import { api } from "./routes/api.ts";

export default {
  fetch: api.fetch,
  async scheduled(event: { scheduledTime: number }, env: Env) {
    await runMinute(env, event.scheduledTime);
  },
};
