import { Router, type CookieOptions, type Router as ExpressRouter } from "express";
import { z } from "zod";
import { AUTH_COOKIE, checkPassword, signSession } from "./tokens";
import { authenticate, currentUser } from "./middleware";
import type { UserRepository } from "./types";
import { badRequest, unauthorized } from "../lib/errors";

const LoginSchema = z.object({
  email: z.string().email().max(254).transform((e) => e.toLowerCase().trim()),
  password: z.string().min(1).max(200),
});

export interface AuthRouterOptions {
  users: UserRepository;
  jwtSecret: string;
  jwtExpiresIn: string;
  secureCookies: boolean;
}

export function authRouter({ users, jwtSecret, jwtExpiresIn, secureCookies }: AuthRouterOptions): ExpressRouter {
  const router = Router();

  const cookieOptions: CookieOptions = {
    httpOnly: true,
    sameSite: "lax",
    secure: secureCookies,
    path: "/",
  };

  router.post("/login", async (req, res, next) => {
    try {
      const parsed = LoginSchema.safeParse(req.body);
      if (!parsed.success) throw badRequest("Email and password are required");

      const user = await users.findByEmail(parsed.data.email);
      // Same error for unknown email, wrong password and inactive user,
      // so the response does not reveal which accounts exist.
      const ok = user && user.isActive && (await checkPassword(parsed.data.password, user.passwordHash));
      if (!ok || !user) throw unauthorized("Invalid email or password");

      res.cookie(AUTH_COOKIE, signSession(user.id, jwtSecret, jwtExpiresIn), cookieOptions);
      res.json({
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          role: user.role,
          organizationId: user.organizationId,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  router.post("/logout", (_req, res) => {
    res.clearCookie(AUTH_COOKIE, cookieOptions);
    res.status(204).end();
  });

  router.get("/me", authenticate(users, jwtSecret), (req, res) => {
    res.json({ user: currentUser(req) });
  });

  return router;
}
