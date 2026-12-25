import { useEffect, useState } from "react";
import { api } from "../lib/api.ts";
import { currentSubscription, disablePush, enablePush, needsHomeScreen, pushSupported } from "../lib/push.ts";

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
    return <p className="text-sm text-muted">
      {needsHomeScreen
        ? "Bildirimler için Paylaş düğmesinden Ana Ekrana Ekle'yi seç ve uygulamayı oradan aç. iOS 16.4 veya üzeri gerekir."
        : "Bu cihaz bildirimleri desteklemiyor. iPhone'da iOS 16.4 veya üzeri gerekir."}
    </p>;
  }

  return (
    <>
      {active ? (
        <>
          <button
            disabled={busy}
            onClick={() => run(() => api("/push/test", "POST"), "Deneme bildirimi gönderildi.")}
            className="crescent-button"
          >
            Deneme bildirimi gönder
          </button>
          <button
            disabled={busy}
            onClick={() => run(disablePush, "Bildirimler kapatıldı.")}
            className="crescent-button crescent-button-quiet"
          >
            Bildirimleri kapat
          </button>
        </>
      ) : (
        <button
          disabled={busy || active === null}
          onClick={() => run(enablePush, "Bildirimler açıldı.")}
          className="crescent-button"
        >
          Bildirimleri aç
        </button>
      )}
      <p role="status" className="text-sm text-muted empty:hidden">{message}</p>
    </>
  );
}
