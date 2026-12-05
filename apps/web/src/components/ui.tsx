"use client";

import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import { Loader2 } from "lucide-react";
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from "react";
import { humanize } from "@/lib/format";

export const cn = (...c: ClassValue[]) => twMerge(clsx(c));

// ---------- buttons ----------

type Variant = "primary" | "secondary" | "ghost" | "danger" | "approve";
const variants: Record<Variant, string> = {
  primary: "bg-carbon text-white hover:bg-[#183380] border-carbon",
  secondary: "bg-sheet text-ink border-line-strong hover:bg-paper",
  ghost: "bg-transparent text-carbon border-transparent hover:bg-carbon-soft",
  danger: "bg-sheet text-fail border-fail/40 hover:bg-fail-soft",
  approve: "bg-pass text-white border-pass hover:bg-[#0b664e]",
};

export function Button({
  variant = "primary",
  busy,
  className,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; busy?: boolean }) {
  return (
    <button
      {...props}
      disabled={props.disabled || busy}
      className={cn(
        "inline-flex h-9 items-center justify-center gap-2 rounded-md border px-3.5 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50",
        variants[variant],
        className,
      )}
    >
      {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
      {children}
    </button>
  );
}

// ---------- form fields ----------

const fieldBase =
  "w-full rounded-md border border-line-strong bg-sheet px-3 text-sm text-ink placeholder:text-muted/70 focus:border-carbon focus:outline-none focus:ring-2 focus:ring-carbon/20";

export const Input = (p: InputHTMLAttributes<HTMLInputElement>) => <input {...p} className={cn(fieldBase, "h-9", p.className)} />;
export const Textarea = (p: TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea {...p} className={cn(fieldBase, "py-2", p.className)} />;
export const Select = (p: SelectHTMLAttributes<HTMLSelectElement>) => <select {...p} className={cn(fieldBase, "h-9 pr-8", p.className)} />;

export function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: ReactNode }) {
  return (
    <label className="block space-y-1.5">
      <span className="text-sm font-medium text-ink">{label}</span>
      {children}
      {error ? <span className="block text-sm text-fail">{error}</span> : hint ? <span className="block text-sm text-muted">{hint}</span> : null}
    </label>
  );
}

// ---------- status ----------

type Tone = "neutral" | "carbon" | "pass" | "warn" | "fail";
const tones: Record<Tone, string> = {
  neutral: "bg-paper text-muted border-line",
  carbon: "bg-carbon-soft text-carbon border-carbon/20",
  pass: "bg-pass-soft text-pass border-pass/20",
  warn: "bg-warn-soft text-warn border-warn/25",
  fail: "bg-fail-soft text-fail border-fail/20",
};

export function Badge({ tone = "neutral", children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return <span className={cn("inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-xs font-medium", tones[tone], className)}>{children}</span>;
}

const STATUS_TONE: Record<string, Tone> = {
  DRAFT: "neutral",
  SUBMITTED: "carbon",
  IN_REVIEW: "carbon",
  AWAITING_APPROVAL: "warn",
  APPROVED: "pass",
  ORDERED: "pass",
  REJECTED: "fail",
  ISSUED: "pass",
  CANCELLED: "neutral",
  QUEUED: "neutral",
  RUNNING: "carbon",
  COMPLETED: "pass",
  FAILED: "fail",
  PASS: "pass",
  WARN: "warn",
  FAIL: "fail",
  UNVERIFIED: "warn",
  NOT_APPLICABLE: "neutral",
  SUCCEEDED: "pass",
  PENDING: "neutral",
  SKIPPED: "neutral",
  CONFIRMED: "pass",
  URGENT: "fail",
  HIGH: "warn",
};

export const StatusBadge = ({ status }: { status: string }) => <Badge tone={STATUS_TONE[status] ?? "neutral"}>{humanize(status)}</Badge>;

// ---------- layout ----------

export function PageHeader({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4 border-b border-line pb-5">
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">{title}</h1>
        {description && <div className="mt-1 max-w-[70ch] text-muted">{description}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Section({ title, description, actions, children, className }: { title: string; description?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn("rounded-lg border border-line bg-sheet", className)}>
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3.5">
        <div>
          <h2 className="font-semibold text-ink">{title}</h2>
          {description && <p className="text-sm text-muted">{description}</p>}
        </div>
        {actions && <div className="flex items-center gap-2">{actions}</div>}
      </header>
      <div className="p-5">{children}</div>
    </section>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-md border border-dashed border-line-strong px-6 py-10 text-center">
      <p className="font-medium text-ink">{title}</p>
      {children && <div className="mx-auto mt-1 max-w-[52ch] text-sm text-muted">{children}</div>}
    </div>
  );
}

export function ErrorNote({ error }: { error: unknown }) {
  if (!error) return null;
  const message = error instanceof Error ? error.message : "Something went wrong";
  return (
    <p role="alert" className="rounded-md border border-fail/25 bg-fail-soft px-3 py-2 text-sm text-fail">
      {message}
    </p>
  );
}

export const Loading = ({ label = "Loading" }: { label?: string }) => (
  <div className="flex items-center gap-2 py-10 text-muted" role="status">
    <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> {label}…
  </div>
);

// ---------- tables ----------

export const Table = ({ children }: { children: ReactNode }) => (
  <div className="overflow-x-auto">
    <table className="w-full border-collapse text-sm">{children}</table>
  </div>
);
export const Th = ({ children, className }: { children?: ReactNode; className?: string }) => (
  <th className={cn("border-b border-line px-3 py-2 text-left text-xs font-medium text-muted", className)}>{children}</th>
);
export const Td = ({ children, className }: { children?: ReactNode; className?: string }) => (
  <td className={cn("border-b border-line px-3 py-2.5 align-top", className)}>{children}</td>
);
