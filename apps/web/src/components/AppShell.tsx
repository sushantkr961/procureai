"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { BarChart3, BookText, ClipboardList, Factory, FileCheck2, Gauge, LogOut } from "lucide-react";
import { can, type Permission } from "@procureai/shared";
import { api } from "@/lib/api";
import { humanize } from "@/lib/format";
import { SessionProvider, useMe } from "./session";
import { cn, Loading } from "./ui";

const NAV: { href: string; label: string; icon: typeof Gauge; permission: Permission }[] = [
  { href: "/", label: "Overview", icon: Gauge, permission: "dashboard:view" },
  { href: "/requests", label: "Purchase requests", icon: ClipboardList, permission: "pr:view_own" },
  { href: "/suppliers", label: "Suppliers", icon: Factory, permission: "supplier:view" },
  { href: "/orders", label: "Purchase orders", icon: FileCheck2, permission: "po:view" },
  { href: "/policies", label: "Policies & assistant", icon: BookText, permission: "assistant:use" },
  { href: "/ai", label: "AI usage & settings", icon: BarChart3, permission: "observability:view" },
];

export function AppShell({ children }: { children: ReactNode }) {
  const { data: user, isLoading, isError } = useMe();
  const router = useRouter();
  const pathname = usePathname();
  const qc = useQueryClient();

  useEffect(() => {
    if (isError) router.replace(`/login?next=${encodeURIComponent(pathname)}`);
  }, [isError, router, pathname]);

  // Employees have no dashboard; send them to their requests.
  useEffect(() => {
    if (user && pathname === "/" && !can(user.role, "dashboard:view")) router.replace("/requests");
  }, [user, pathname, router]);

  if (isLoading || !user) return <div className="p-10"><Loading label="Checking your session" /></div>;

  if (!user.organizationId) {
    return (
      <div className="mx-auto max-w-lg p-10">
        <h1 className="text-xl font-semibold">Platform admin</h1>
        <p className="mt-2 text-muted">This account manages the platform and has no organization. Sign in with an organization account to work with purchase requests.</p>
      </div>
    );
  }

  const logout = async () => {
    await api.post("/auth/logout");
    qc.clear();
    router.replace("/login");
  };

  const items = NAV.filter((n) => can(user.role, n.permission));
  // Hiding a menu item is not enough: someone can still type the URL. The API
  // refuses the data (403); this shows a clear message instead of an empty page.
  const section = NAV.find((n) => n.href !== "/" && pathname.startsWith(n.href));
  const allowed = !section || can(user.role, section.permission);

  return (
    <SessionProvider user={user}>
      <div className="min-h-screen md:grid md:grid-cols-[232px_1fr]">
        <aside className="border-b border-line bg-sheet md:sticky md:top-0 md:h-screen md:border-b-0 md:border-r">
          <div className="flex h-full flex-col">
            <div className="px-5 py-5">
              <Link href="/" className="block text-lg font-semibold tracking-tight text-ink">
                Procure<span className="text-carbon">AI</span>
              </Link>
            </div>
            <nav aria-label="Main" className="flex gap-1 overflow-x-auto px-3 pb-3 md:flex-col md:overflow-visible md:pb-0">
              {items.map(({ href, label, icon: Icon }) => {
                const active = href === "/" ? pathname === "/" : pathname.startsWith(href);
                return (
                  <Link
                    key={href}
                    href={href}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "flex shrink-0 items-center gap-2.5 rounded-md px-3 py-2 text-sm",
                      active ? "bg-carbon-soft font-medium text-carbon" : "text-muted hover:bg-paper hover:text-ink",
                    )}
                  >
                    <Icon className="h-4 w-4" aria-hidden />
                    {label}
                  </Link>
                );
              })}
            </nav>
            <div className="mt-auto hidden border-t border-line px-5 py-4 md:block">
              <p className="truncate text-sm font-medium">{user.name}</p>
              <p className="truncate text-xs text-muted">{humanize(user.role)}</p>
              <button onClick={logout} className="mt-3 inline-flex items-center gap-1.5 text-sm text-muted hover:text-ink">
                <LogOut className="h-4 w-4" aria-hidden /> Sign out
              </button>
            </div>
          </div>
        </aside>
        <main className="min-w-0 px-4 py-6 md:px-10 md:py-8">
          <div className="mx-auto max-w-6xl">
            {allowed ? children : (
              <div className="mx-auto max-w-lg py-16 text-center">
                <h1 className="text-xl font-semibold">You don&rsquo;t have access to {section!.label.toLowerCase()}</h1>
                <p className="mt-2 text-muted">Your role ({humanize(user.role)}) can&rsquo;t open this page. Ask your organization admin if you need access.</p>
                <Link href={items[0]?.href ?? "/"} className="mt-6 inline-block font-medium text-carbon underline">Go to {items[0]?.label ?? "home"}</Link>
              </div>
            )}
          </div>
        </main>
      </div>
    </SessionProvider>
  );
}
