import { buildPushHTTPRequest } from "@pushforge/builder";
import { deleteSubscription, subscriptions } from "../db/queries.ts";
import type { Env } from "../env.ts";
import { privateKey } from "./key.ts";

export interface Notice {
  title: string;
  body: string;
  url: string;
  tag: string;
  urgent: boolean;
}

/** Tarayıcının abonelikte istediği açık anahtar, gizli anahtardan türetilir. */
export function publicKey(jwk: string): string {
  const { x, y } = JSON.parse(jwk) as { x: string; y: string };
  const bytes = (part: string) => atob(part.replace(/-/g, "+").replace(/_/g, "/"));
  return btoa(`\x04${bytes(x)}${bytes(y)}`).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Kişinin kayıtlı telefonlarına gönderir; ulaşan cihaz sayısını döndürür. Ölü kayıtları siler. */
export async function sendNotice(env: Env, userId: number, notice: Notice): Promise<{ delivered: number; devices: number }> {
  const devices = await subscriptions(env.DB, userId);
  const privateJWK = await privateKey(env.DB);
  let delivered = 0;
  for (const device of devices) {
    try {
      const request = await buildPushHTTPRequest({
        privateJWK,
        subscription: { endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth } },
        message: {
          payload: { title: notice.title, body: notice.body, url: notice.url, tag: notice.tag, urgent: notice.urgent },
          adminContact: device.origin,
          options: { ttl: notice.urgent ? 21_600 : 7_200, urgency: "high" },
        },
      });
      const response = await fetch(request.endpoint, {
        method: "POST",
        headers: request.headers,
        body: request.body,
        signal: AbortSignal.timeout(10_000),
      });
      if (response.ok) delivered++;
      else if (response.status === 404 || response.status === 410) await deleteSubscription(env.DB, device.endpoint);
      else console.error("push", response.status, (await response.text()).slice(0, 200));
    } catch (error) {
      console.error("push", error);
    }
  }
  return { delivered, devices: devices.length };
}
