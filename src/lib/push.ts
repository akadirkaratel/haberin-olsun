import { api } from "./api.ts";

export const pushSupported =
  "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

/** iPhone ve iPad'de bildirim yalnızca ana ekrandan açılan uygulamada çalışır; oturumu da Safari'ninkinden ayrıdır. */
export const needsHomeScreen =
  (/iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) &&
  !matchMedia("(display-mode: standalone)").matches;

function keyBytes(key: string): Uint8Array<ArrayBuffer> {
  const raw = atob(key.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (char) => char.charCodeAt(0));
}

export async function currentSubscription(): Promise<PushSubscription | null> {
  if (!pushSupported) return null;
  const registration = await navigator.serviceWorker.getRegistration();
  return (await registration?.pushManager.getSubscription()) ?? null;
}

export async function enablePush(): Promise<void> {
  if ((await Notification.requestPermission()) !== "granted") {
    throw new Error("Bildirim izni verilmedi. Tarayıcının site ayarlarından izin verebilirsin.");
  }
  const { key } = await api<{ key: string }>("/push/key");
  const registration = await navigator.serviceWorker.ready;
  const wanted = keyBytes(key);
  let subscription = await registration.pushManager.getSubscription();
  const used = subscription?.options.applicationServerKey;
  if (subscription && (!used || new Uint8Array(used).join() !== wanted.join())) {
    await subscription.unsubscribe(); // Sunucu anahtarı değişmiş.
    subscription = null;
  }
  subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: wanted });
  await api("/push/subscribe", "POST", subscription.toJSON());
}

export async function disablePush(): Promise<void> {
  const subscription = await currentSubscription();
  if (!subscription) return;
  await api("/push/unsubscribe", "POST", { endpoint: subscription.endpoint });
  await subscription.unsubscribe();
}

/** Uygulama her açıldığında telefon kaydını tazeler. */
export async function renewPush(): Promise<void> {
  if (pushSupported && Notification.permission === "granted" && (await currentSubscription())) await enablePush();
}
