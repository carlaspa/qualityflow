import { Alert, Button } from "@/components/ui";
import { createWorkspace } from "./actions";

export const metadata = { title: "Primeros pasos" };

export default async function OnboardingPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  return (
    <main className="mx-auto max-w-lg p-6">
      <h1 className="text-xl font-semibold text-brand-900">Configurá tu espacio</h1>
      <p className="mb-6 text-sm text-slate-500">La cuenta es quien contrata; la organización es la empresa cuyo sistema de calidad se gestiona.</p>
      {sp.error && <div className="mb-4"><Alert>{sp.error}</Alert></div>}
      <form action={createWorkspace} className="space-y-4 rounded-lg border border-slate-200 bg-white p-5 shadow-sm">
        <label>Nombre de la cuenta<input name="account_name" required placeholder="Ej.: Estudio Calidad Total" /></label>
        <label>Tipo de cuenta
          <select name="kind" defaultValue="company">
            <option value="company">Empresa (gestiona su propio sistema)</option>
            <option value="consultancy">Consultora (gestiona varias empresas)</option>
          </select>
        </label>
        <label>Nombre de la organización<input name="org_name" required placeholder="Ej.: Metalúrgica Norte S.A." /></label>
        <label>Identificador para la dirección web<input name="slug" required pattern="[a-z0-9][a-z0-9\-]{1,62}" placeholder="metalurgica-norte" /></label>
        <Button className="w-full">Crear y entrar</Button>
      </form>
    </main>
  );
}
