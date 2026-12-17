import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Mis organizaciones" };

export default async function OrgsPage() {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) redirect("/login");

  // Incorpora invitaciones pendientes dirigidas a este correo.
  await supabase.rpc("accept_pending_invitations");

  const { data: orgs } = await supabase.from("organizations").select("id, name, slug").order("name");
  if (!orgs || orgs.length === 0) redirect("/onboarding");
  if (orgs.length === 1) redirect(`/o/${orgs[0].slug}`);

  return (
    <main className="mx-auto max-w-2xl p-6">
      <h1 className="text-xl font-semibold text-brand-900">Elegí una organización</h1>
      <p className="mb-6 text-sm text-slate-500">Cada organización es un espacio separado: la información no se mezcla.</p>
      <ul className="grid gap-3 sm:grid-cols-2">
        {orgs.map((o) => (
          <li key={o.id}>
            <a href={`/o/${o.slug}`} className="block rounded-lg border border-slate-200 bg-white p-4 shadow-sm hover:border-brand-600">
              <span className="font-medium text-slate-900">{o.name}</span>
            </a>
          </li>
        ))}
      </ul>
      <form action="/auth/signout" method="post" className="mt-8">
        <button className="text-sm text-slate-500 underline">Salir</button>
      </form>
    </main>
  );
}
