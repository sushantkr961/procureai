"use client";

import { createContext, useContext, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { can, type Permission } from "@procureai/shared";
import { api, type Me } from "@/lib/api";

const SessionContext = createContext<Me | null>(null);

export function useMe() {
  return useQuery({
    queryKey: ["me"],
    queryFn: async () => (await api.get<{ user: Me }>("/auth/me")).user,
    retry: false,
    staleTime: 60_000,
  });
}

export function SessionProvider({ user, children }: { user: Me; children: ReactNode }) {
  return <SessionContext.Provider value={user}>{children}</SessionContext.Provider>;
}

export function useUser(): Me {
  const u = useContext(SessionContext);
  if (!u) throw new Error("useUser outside SessionProvider");
  return u;
}

/** UI-only check; the API enforces the same permission. */
export function useCan(permission: Permission) {
  return can(useUser().role, permission);
}
