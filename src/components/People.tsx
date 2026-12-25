import { useEffect, useState, type FormEvent } from "react";
import { api, type Person } from "../lib/api.ts";

type Reply = { people: Person[]; password?: string };

function invitation(password: string): string {
  return `Haberin Olsun uygulamasına davetlisin.

Adres: ${location.origin}
Parola: ${password}

iPhone: Adresi Safari'de aç, Paylaş düğmesinden (görünmüyorsa önce ••• düğmesi) Ana Ekrana Ekle'yi seç. Uygulamayı ana ekrandaki simgesinden açıp parolayla gir.
Android: Adresi Chrome'da aç, parolayla gir, menüden uygulamayı yükle.
Bildirimler için uygulamada Ayarlar > Bildirimleri aç.`;
}

/** Yalnızca uygulamanın sahibine görünür. */
export function People() {
  const [people, setPeople] = useState<Person[]>([]);
  const [name, setName] = useState("");
  const [invite, setInvite] = useState<{ name: string; password: string } | null>(null);
  const [asking, setAsking] = useState<{ id: number; action: "password" | "remove" } | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<Reply>("/people").then((reply) => setPeople(reply.people), (cause: Error) => setMessage(cause.message));
  }, []);

  async function send(path: string, method: string, person: string, body?: unknown) {
    setBusy(true);
    setMessage("");
    try {
      const reply = await api<Reply>(path, method, body);
      setPeople(reply.people);
      setInvite(reply.password ? { name: person, password: reply.password } : null);
      setAsking(null);
      return true;
    } catch (cause) {
      setMessage((cause as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function add(event: FormEvent) {
    event.preventDefault();
    if (await send("/people", "POST", name.trim(), { name })) setName("");
  }

  async function share() {
    const text = invitation(invite!.password);
    try {
      if (navigator.share) await navigator.share({ text });
      else {
        await navigator.clipboard.writeText(text);
        setMessage("Davet kopyalandı.");
      }
    } catch (cause) {
      if ((cause as Error).name !== "AbortError") setMessage("Paylaşılamadı. Adresi ve parolayı elle gönder.");
    }
  }

  return (
    <>
      <p className="text-sm text-muted">Eklediğin kişi kendi parolasıyla girer; gazetecileri, ayarları ve bildirimleri seninkinden ayrıdır.</p>
      {invite && (
        <div role="status" className="grid gap-3 rounded-lg bg-raised p-4">
          <p className="text-sm">{invite.name} için parola. Bir daha gösterilmeyecek, şimdi gönder.</p>
          <p className="text-xl font-semibold tracking-wide select-all">{invite.password}</p>
          <button onClick={() => void share()} className="crescent-button">Daveti gönder</button>
        </div>
      )}
      {people.length > 0 && (
        <ul className="grid gap-2">
          {people.map((person) => (
            <li key={person.id} className="flex flex-wrap items-center justify-between gap-x-4 text-sm">
              <span className="font-semibold">{person.name}</span>
              <span className="flex gap-5 font-medium">
                {asking?.id === person.id ? (
                  <>
                    <button disabled={busy} onClick={() => setAsking(null)} className="py-3">Vazgeç</button>
                    {asking.action === "remove" ? (
                      <button disabled={busy} onClick={() => void send(`/people/${person.id}`, "DELETE", person.name)} className="py-3 text-accent">
                        Evet, çıkar
                      </button>
                    ) : (
                      <button disabled={busy} onClick={() => void send(`/people/${person.id}/password`, "POST", person.name)} className="py-3 text-accent">
                        Eskisini iptal et
                      </button>
                    )}
                  </>
                ) : (
                  <>
                    <button disabled={busy} onClick={() => setAsking({ id: person.id, action: "password" })} className="py-3">
                      Yeni parola
                    </button>
                    <button disabled={busy} onClick={() => setAsking({ id: person.id, action: "remove" })} className="py-3 text-accent">Çıkar</button>
                  </>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={add} className="grid gap-3">
        <label htmlFor="person" className="text-sm font-medium">Kişinin adı</label>
        <input id="person" required maxLength={40} autoComplete="off" value={name} onChange={(event) => setName(event.target.value)}
          className="rounded-full border border-line bg-raised px-5 py-3 text-base" />
        <button disabled={busy} className="crescent-button crescent-button-quiet">Kişi ekle</button>
      </form>
      <p role="status" className="text-sm text-accent empty:hidden">{message}</p>
    </>
  );
}
