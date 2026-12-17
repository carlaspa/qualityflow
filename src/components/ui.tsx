import type { ReactNode } from "react";

export function Card({ title, children, actions, className = "" }: {
  title?: ReactNode; children: ReactNode; actions?: ReactNode; className?: string;
}) {
  return (
    <section className={`rounded-lg border border-slate-200 bg-white shadow-sm ${className}`}>
      {(title || actions) && (
        <header className="flex items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
          <h2 className="text-sm font-semibold text-slate-800">{title}</h2>
          {actions}
        </header>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}

const BTN = {
  primary: "bg-brand-700 text-white hover:bg-brand-800",
  secondary: "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50",
  danger: "bg-bad text-white hover:opacity-90",
  success: "bg-ok text-white hover:opacity-90",
};

export function Button({ children, variant = "primary", type = "submit", className = "", ...rest }: {
  children: ReactNode; variant?: keyof typeof BTN; type?: "submit" | "button"; className?: string;
  name?: string; value?: string; formAction?: (fd: FormData) => void | Promise<void>;
}) {
  return (
    <button type={type} className={`inline-flex items-center justify-center rounded-md px-3 py-2 text-sm font-medium transition ${BTN[variant]} ${className}`} {...rest}>
      {children}
    </button>
  );
}

const TONE = {
  neutral: "bg-slate-100 text-slate-700",
  info: "bg-brand-100 text-brand-800",
  ok: "bg-ok-bg text-ok",
  warn: "bg-warn-bg text-warn",
  bad: "bg-bad-bg text-bad",
};
export type Tone = keyof typeof TONE;

export function Badge({ children, tone = "neutral" }: { children: ReactNode; tone?: Tone }) {
  return <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${TONE[tone]}`}>{children}</span>;
}

export function statusTone(status: string): Tone {
  switch (status) {
    case "closed": return "ok";
    case "pending_verification": return "info";
    case "reopened": return "bad";
    case "open": return "warn";
    default: return "neutral";
  }
}

export function Alert({ children, tone = "bad" }: { children: ReactNode; tone?: Tone }) {
  return <div role="alert" className={`rounded-md px-4 py-3 text-sm ${TONE[tone]}`}>{children}</div>;
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <div>
      <label>{label}{children}</label>
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
    </div>
  );
}

export function Stat({ label, value, tone = "neutral", href }: { label: string; value: number; tone?: Tone; href?: string }) {
  const body = (
    <div className={`rounded-lg border border-slate-200 bg-white p-4 shadow-sm ${href ? "hover:border-brand-600" : ""}`}>
      <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</p>
      <p className={`mt-2 text-3xl font-semibold ${tone === "bad" && value > 0 ? "text-bad" : tone === "warn" && value > 0 ? "text-warn" : tone === "ok" ? "text-ok" : "text-brand-900"}`}>{value}</p>
    </div>
  );
  return href ? <a href={href}>{body}</a> : body;
}
