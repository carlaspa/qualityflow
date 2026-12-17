import { Alert, Button } from "@/components/ui";
import { signUp } from "../login/actions";

export const metadata = { title: "Crear cuenta" };

export default async function SignupPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  return (
    <main className="flex min-h-screen items-center justify-center bg-brand-900 p-4">
      <div className="w-full max-w-sm rounded-xl bg-white p-6 shadow-xl">
        <h1 className="text-xl font-bold text-brand-900">Crear cuenta</h1>
        <p className="mb-6 text-sm text-slate-500">Después vas a crear tu primera organización.</p>
        {sp.error && <div className="mb-4"><Alert>{sp.error}</Alert></div>}
        {sp.sent ? (
          <Alert tone="ok">Te enviamos un correo para confirmar la cuenta. Abrilo desde este dispositivo.</Alert>
        ) : (
          <form action={signUp} className="space-y-4">
            <label>Nombre y apellido<input name="full_name" required minLength={2} autoComplete="name" /></label>
            <label>Correo<input name="email" type="email" required autoComplete="email" /></label>
            <label>Contraseña<input name="password" type="password" required minLength={10} autoComplete="new-password" /></label>
            <Button className="w-full">Crear cuenta</Button>
          </form>
        )}
        <p className="mt-6 text-center text-sm text-slate-600"><a className="text-brand-700 underline" href="/login">Ya tengo cuenta</a></p>
      </div>
    </main>
  );
}
