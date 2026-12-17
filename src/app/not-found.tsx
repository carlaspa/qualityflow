export default function NotFound() {
  return (
    <main className="mx-auto max-w-md p-10 text-center">
      <h1 className="text-xl font-semibold text-brand-900">No encontrado</h1>
      <p className="mt-2 text-sm text-slate-600">La página no existe o no tenés acceso a esta organización.</p>
      <a className="mt-6 inline-block text-sm font-medium text-brand-700 underline" href="/orgs">Ir a mis organizaciones</a>
    </main>
  );
}
