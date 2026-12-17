import type { ReactNode } from "react";
import { getT } from "@/lib/org";

export default async function OrgLayout({ children, params }: { children: ReactNode; params: Promise<{ org: string }> }) {
  const { org: slug } = await params;
  const { ctx, t } = await getT(slug);
  const base = `/o/${slug}`;
  const nav = [
    { href: base, label: t.nav.dashboard },
    { href: `${base}/findings`, label: t.nav.findings },
    { href: `${base}/actions`, label: t.nav.actions },
  ];
  return (
    <div className="min-h-screen md:flex">
      <aside className="bg-brand-900 text-white md:w-60 md:shrink-0">
        <div className="flex items-center justify-between px-4 py-4 md:block">
          <div>
            <p className="text-lg font-bold tracking-wide">QUALITYFLOW</p>
            <p className="truncate text-xs text-brand-100/80" title={ctx.org.name}>{ctx.org.name}</p>
          </div>
          <a href="/orgs" className="text-xs text-brand-100 underline md:mt-2 md:inline-block">{t.nav.switchOrg}</a>
        </div>
        <nav className="flex gap-1 overflow-x-auto px-2 pb-2 md:flex-col md:pb-4">
          {nav.map((n) => (
            <a key={n.href} href={n.href} className="whitespace-nowrap rounded-md px-3 py-2 text-sm text-brand-100 hover:bg-brand-800 hover:text-white">
              {n.label}
            </a>
          ))}
        </nav>
        <div className="hidden border-t border-brand-800 px-4 py-3 text-xs text-brand-100/80 md:block">
          <p className="truncate">{ctx.user.email}</p>
          <p>{t.role[ctx.role as keyof typeof t.role]}</p>
          <form action="/auth/signout" method="post"><button className="mt-2 underline">{t.nav.signOut}</button></form>
        </div>
      </aside>
      <main className="flex-1 p-4 md:p-8">{children}</main>
    </div>
  );
}
