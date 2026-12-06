"use client";

import { Suspense, useState, type FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { Button, ErrorNote, Field, Input } from "@/components/ui";

const DEMO = [
  { email: "procurement@acme-steel.test", who: "Priya Nair", role: "Procurement manager" },
  { email: "approver@acme-steel.test", who: "Rohan Gupta", role: "Approver" },
  { email: "employee@acme-steel.test", who: "Vikram Singh", role: "Employee" },
  { email: "admin@acme-steel.test", who: "Aarav Mehta", role: "Organization admin" },
];

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const qc = useQueryClient();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const submit = async (e?: FormEvent, override?: { email: string; password: string }) => {
    e?.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.post("/auth/login", override ?? { email, password });
      await qc.invalidateQueries({ queryKey: ["me"] });
      const next = params.get("next");
      router.replace(next && next.startsWith("/") && !next.startsWith("//") ? next : "/");
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid min-h-screen lg:grid-cols-[1fr_520px]">
      <div className="hidden flex-col justify-between bg-ink p-12 text-white lg:flex">
        <p className="text-lg font-semibold">
          Procure<span className="text-[#9db4ee]">AI</span>
        </p>
        <div className="max-w-[46ch]">
          <p className="text-3xl font-semibold leading-tight tracking-tight">Every quotation read, every supplier compared, every rule checked. You make the call.</p>
          <p className="mt-4 text-white/70">
            AI does the paperwork. The ranking is calculated from verified numbers, every policy finding cites its source, and nothing is ordered until a person approves it.
          </p>
        </div>
        <p className="text-sm text-white/50">Demo data only. All companies, people and suppliers are fictional.</p>
      </div>

      <div className="flex items-center justify-center px-6 py-12">
        <div className="w-full max-w-sm">
          <h1 className="text-2xl font-semibold tracking-tight">Sign in</h1>
          <p className="mt-1 text-muted">Use your work email and password.</p>

          <form onSubmit={submit} className="mt-8 space-y-4">
            <Field label="Email">
              <Input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
            </Field>
            <Field label="Password">
              <Input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
            </Field>
            <ErrorNote error={error} />
            <Button type="submit" busy={busy} className="w-full">
              Sign in
            </Button>
          </form>

          <div className="mt-10 border-t border-line pt-6">
            <p className="text-sm font-medium">Try a demo account at Acme Steel Works</p>
            <p className="text-sm text-muted">Each role sees different screens and actions.</p>
            <ul className="mt-3 divide-y divide-line rounded-md border border-line bg-sheet">
              {DEMO.map((d) => (
                <li key={d.email}>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => submit(undefined, { email: d.email, password: "Demo@1234" })}
                    className="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left text-sm hover:bg-paper disabled:opacity-50"
                  >
                    <span className="font-medium">{d.who}</span>
                    <span className="text-muted">{d.role}</span>
                  </button>
                </li>
              ))}
            </ul>
            <button
              type="button"
              disabled={busy}
              onClick={() => submit(undefined, { email: "superadmin@procureai.test", password: "Demo@1234" })}
              className="mt-3 text-sm text-muted underline hover:text-ink disabled:opacity-50"
            >
              Sign in as the platform Super Admin
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
