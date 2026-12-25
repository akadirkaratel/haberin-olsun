import { useEffect, useState } from "react";
import { api } from "../lib/api.ts";
import { currentSubscription, disablePush, enablePush, pushSupported } from "../lib/push.ts";

export function PushToggle() {
  const [active, setActive] = useState<boolean | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    currentSubscription().then((subscription) => setActive(subscription !== null), () => setActive(false));
  }, []);

  async function run(action: () => Promise<unknown>, done: string) {
    setBusy(true);
    setMessage("");
    try {
      await action();
      setMessage(done);
    } catch (cause) {
      setMessage((cause as Error).message);
    }
    setActive((await currentSubscription().catch(() => null)) !== null);
    setBusy(false);
  }

  if (!pushSupported) {
    return <p className="text-sm text-muted">Bu tarayıcı bildirimleri desteklemiyor. iPhone'da önce uygulamayı ana ekrana ekle.</p>;
  }

  return (
    <>
      {active ? (
        <>
          <button
            disabled={busy}
            onClick={() => run(() => api("/push/test", "POST"), "Deneme bildirimi gönderildi.")}
            className="rounded-lg bg-ink px-4 py-3 font-semibold text-page disabled:opacity-60"
          >
            Deneme bildirimi gönder
          </button>
          <button
            disabled={busy}
            onClick={() => run(disablePush, "Bildirimler kapatıldı.")}
            className="rounded-lg border border-line px-4 py-3 text-sm font-medium"
          >
            Bildirimleri kapat
          </button>
        </>
      ) : (
        <button
          disabled={busy || active === null}
          onClick={() => run(enablePush, "Bildirimler açıldı.")}
          className="rounded-lg bg-ink px-4 py-3 font-semibold text-page disabled:opacity-60"
        >
          Bildirimleri aç
        </button>
      )}
      <p role="status" className="text-sm text-muted empty:hidden">{message}</p>
    </>
  );
}
