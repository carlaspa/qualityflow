import { Alert, Button } from "@/components/ui";
import { sendMagicLink, signInWithPassword } from "./actions";

export const metadata = { title: "Ingresar" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  return (
    <main className="flex min-h-screen items-center justify-center bg-brand-900 p-4">
      <div className="w-full max-w-sm rounded-xl bg-white p-6 shadow-xl">
        <h1 className="text-2xl font-bold text-brand-900">QUALITYFLOW</h1>
        <p className="mb-6 text-sm text-slate-500">Gestión de calidad ISO 9001</p>
        {sp.error && <div className="mb-4"><Alert>{sp.error}</Alert></div>}
        {sp.sent && <div className="mb-4"><Alert tone="ok">Si el correo está registrado, te enviamos un enlace para ingresar.</Alert></div>}
        <form action={signInWithPassword} className="space-y-4">
          <input type="hidden" name="next" value={sp.next ?? "/orgs"} />
          <label>Correo<input name="email" type="email" autoComplete="email" required /></label>
          <label>Contraseña<input name="password" type="password" autoComplete="current-password" required minLength={8} /></label>
          <Button className="w-full">Ingresar</Button>
          <Button variant="secondary" className="w-full" formAction={sendMagicLink}>Enviarme un enlace por correo</Button>
        </form>
        <p className="mt-6 text-center text-sm text-slate-600">
          ¿No tenés cuenta? <a className="font-medium text-brand-700 underline" href="/signup">Crear cuenta</a>
        </p>
      </div>
    </main>
  );
}
