import { useState, type FormEvent } from "react";
import { api } from "../lib/api.ts";
import { needsHomeScreen } from "../lib/push.ts";

export function Login({ onLogin }: { onLogin: () => Promise<void> }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api("/login", "POST", { password });
      await onLogin();
    } catch (cause) {
      setError((cause as Error).message);
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto grid min-h-dvh max-w-sm content-center p-6">
      <div className="carpet-rug mb-8 grid h-60 place-items-center">
        <img src="/icons/icon-192.png" alt="" className="size-32 rounded-full" />
      </div>
      <h1 className="text-3xl font-bold tracking-tight">Haberin Olsun</h1>
      {needsHomeScreen && (
        <div className="mt-6 grid gap-2 text-sm">
          <p className="font-semibold">Önce ana ekrana ekle</p>
          <p className="text-muted">
            Safari'de Paylaş düğmesine (görünmüyorsa önce ••• düğmesine), sonra Ana Ekrana Ekle'ye dokun. Uygulamayı ana ekrandaki simgesinden açıp orada
            giriş yap; iPhone'da bildirimler yalnızca öyle gelir.
          </p>
        </div>
      )}
      <form onSubmit={submit} className="mt-8 grid gap-3">
        <label htmlFor="password" className="text-sm font-medium">Parola</label>
        <input
          id="password"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          className="rounded-full border border-line bg-raised px-5 py-3 text-base"
        />
        {error && <p role="alert" className="text-sm text-accent">{error}</p>}
        <button disabled={busy} className="crescent-button">
          Giriş yap
        </button>
      </form>
    </main>
  );
}
