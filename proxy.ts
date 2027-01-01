import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { jwtVerify } from "jose";
import { randomBytes } from "node:crypto";

// Enforce JWT secret: MUST be set in environment, no fallback allowed
function getJWTSecret(): Uint8Array {
  const secret = process.env.NEXTAUTH_SECRET || process.env.AUTH_SECRET;
  if (!secret) {
    throw new Error(
      "FATAL: JWT secret is not configured. Set NEXTAUTH_SECRET or AUTH_SECRET environment variable. " +
      "This is a security-critical requirement to prevent session forgery."
    );
  }
  return new TextEncoder().encode(secret);
}

const SECRET = getJWTSecret();

// --- Simple in-memory rate limiter (single-instance; use Redis/Upstash for multi-instance prod) ---
type RateBucket = { count: number; resetAt: number };
const rateBuckets = new Map<string, RateBucket>();

function rateLimit(key: string, limit: number, windowMs: number): { allowed: boolean; retryAfter: number } {
  const now = Date.now();
  const bucket = rateBuckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfter: 0 };
  }
  if (bucket.count >= limit) {
    return { allowed: false, retryAfter: Math.ceil((bucket.resetAt - now) / 1000) };
  }
  bucket.count += 1;
  return { allowed: true, retryAfter: 0 };
}

// Periodic cleanup to avoid unbounded memory growth
if (typeof setInterval !== "undefined") {
  setInterval(() => {
    const now = Date.now();
    for (const [k, v] of rateBuckets) {
      if (v.resetAt <= now) rateBuckets.delete(k);
    }
  }, 60_000).unref?.();
}

const PUBLIC_PATHS = ["/", "/login", "/register", "/api/login", "/api/logout", "/terms", "/privacy", "/legal", "/help"];
const PUBLIC_PREFIXES = ["/api/auth"];

// Bridge sync is passed through so its route handler can validate either a
// service Bearer token or a user session. Link claim/revoke/status are
// service-token endpoints; their handlers enforce auth themselves.
const PUBLIC_API_EXACT = new Set([
  "/api/login",
  "/api/logout",
  "/api/register",
  "/api/fx-rate",
  "/api/health",
  "/api/bridge/sync",
  // Stripe webhook: authenticated by its signature inside the route handler.
  "/api/billing/webhook",
  // In-app support form: authenticated by the shop Bridge key in the handler.
  "/api/support/inapp",
  // Admin license bridge — ตรวจ service token ใน route handler เอง (MBS_ADMIN_LICENSE_TOKEN)
  // ห้ามใช้ MBS_BRIDGE_TOKEN ซ้ำ; endpoint นี้ต้องไม่ถูก session guard ของ proxy บล็อก
  "/api/bridge/admin-license",
  "/api/bridge/link/claim",
  "/api/bridge/link/revoke",
  "/api/bridge/link/status",
  // INTL sync is machine-to-machine; routes enforce the signed gateway proof,
  // branch certificate binding, token, and feature gates themselves.
  "/api/intl-sync/push",
  "/api/intl-sync/poll-queue",
  "/api/intl-sync/token/rotate",
  "/api/intl-sync/token/confirm",
  "/api/intl-sync/token/revoke",
  "/api/intl-sync/health",
  // LINE Messaging API webhook — cannot present a session cookie. Authenticity is
  // enforced inside the route with the x-line-signature HMAC (channel secret).
  "/api/support/line/webhook",
]);
const PUBLIC_API_PREFIXES = ["/api/auth"];

function isPublicApi(pathname: string): boolean {
  return (
    PUBLIC_API_EXACT.has(pathname) ||
    PUBLIC_API_PREFIXES.some(
      (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
    )
  );
}

function isMutatingMethod(method: string): boolean {
  return !["GET", "HEAD", "OPTIONS"].includes(method.toUpperCase());
}

function hasBearerAuthorization(req: NextRequest): boolean {
  const auth = req.headers.get("authorization") || "";
  return /^Bearer\s+\S+/i.test(auth);
}

function getOriginMismatch(req: NextRequest): boolean {
  const origin = req.headers.get("origin");
  if (origin) {
    try {
      return new URL(origin).host !== req.nextUrl.host;
    } catch {
      return true;
    }
  }
  // No Origin header: still block explicit cross-site browser navigations/fetches.
  return req.headers.get("sec-fetch-site") === "cross-site";
}

function buildCsp(nonce: string): string {
  const isDev = process.env.NODE_ENV === "development";
  const scriptSrc = isDev
    ? `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' 'unsafe-eval'`
    : `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`;
  // style-src keeps unsafe-inline because Next/Tailwind may inject inline styles.
  // Adding nonce here breaks inline styles under CSP3 (unsafe-inline ignored when nonce present).
  return [
    "default-src 'self'",
    scriptSrc,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    "connect-src 'self' https://*.neon.tech https://generativelanguage.googleapis.com https://*.googleapis.com https://*.vercel.app",
    "frame-ancestors 'self'",
  ].join("; ") + ";";
}

const DEFAULT_ALLOWED_ORIGINS = [
  "https://micro-business-suite.vercel.app",
  "https://micro-business-admin.vercel.app",
  "https://micro-business-fnb.vercel.app",
  "https://micro-business-retail.vercel.app",
  "https://micro-business-service.vercel.app",
  "https://micro-business-rental.vercel.app",
  "https://micro-business-hotel.vercel.app",
  "https://micro-business-pharmacy.vercel.app",
];

function allowedOrigins(): string[] {
  const raw = process.env.CORS_ALLOWED_ORIGINS || "";
  const fromEnv = raw.split(",").map((v) => v.trim()).filter(Boolean);
  return Array.from(new Set([...DEFAULT_ALLOWED_ORIGINS, ...fromEnv]));
}

function corsOrigin(req: NextRequest): string | null {
  const origin = req.headers.get("origin");
  if (!origin) return null;
  if (origin === req.nextUrl.origin) return origin;
  return allowedOrigins().includes(origin) ? origin : null;
}

function applyCors(req: NextRequest, res: NextResponse): NextResponse {
  const origin = corsOrigin(req);
  if (origin) {
    res.headers.set("Access-Control-Allow-Origin", origin);
    res.headers.set("Vary", "Origin");
    res.headers.set("Access-Control-Allow-Methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS");
    res.headers.set("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Requested-With");
    res.headers.set("Access-Control-Max-Age", "600");
  }
  return res;
}

function withSecurityHeaders(res: NextResponse, nonce: string): NextResponse {
  res.headers.set("Content-Security-Policy", buildCsp(nonce));
  res.headers.set("x-nonce", nonce);
  return res;
}

function nextWithNonce(req: NextRequest, nonce: string): NextResponse {
  const requestHeaders = new Headers(req.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", buildCsp(nonce));
  const res = NextResponse.next({ request: { headers: requestHeaders } });
  return withSecurityHeaders(res, nonce);
}

async function verifyToken(token: string) {
  try {
    const { payload } = await jwtVerify(token, SECRET);
    return payload;
  } catch {
    return null;
  }
}

export async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const isApi = pathname.startsWith("/api/");
  const nonce = randomBytes(16).toString("base64");

  if (req.method === "OPTIONS") {
    const preflight = new NextResponse(null, { status: 204 });
    return applyCors(req, withSecurityHeaders(preflight, nonce));
  }

  // CSRF guard for browser-initiated mutating API requests (P1-02).
  // Bridge/machine clients authenticated by Bearer token are exempt.
  if (isApi && isMutatingMethod(req.method) && !hasBearerAuthorization(req) && getOriginMismatch(req)) {
    return applyCors(req, NextResponse.json(
      { error: "Invalid origin (CSRF)", errors: ["CSRF_ORIGIN_MISMATCH"] },
      { status: 403, headers: { "Cache-Control": "no-store" } }
    ));
  }

  if (pathname === "/api/register" && req.method === "POST") {
    const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "unknown";
    const rl = rateLimit(`register:${ip}`, 5, 15 * 60_000);
    if (!rl.allowed) {
      return applyCors(req, NextResponse.json(
        { error: "ส่งคำขอสมัครบ่อยเกินไป กรุณารอสักครู่แล้วลองใหม่" },
        { status: 429, headers: { "Retry-After": String(rl.retryAfter), "Cache-Control": "no-store" } }
      ));
    }
  }

  // Rate limiting: login endpoint (brute-force protection)
  if (pathname === "/api/login") {
    const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "unknown";
    const rl = rateLimit(`login:${ip}`, 10, 60_000);
    if (!rl.allowed) {
      return applyCors(req, NextResponse.json(
        { error: "Too many requests. Try again later." },
        { status: 429, headers: { "Retry-After": String(rl.retryAfter) } }
      ));
    }
  }

  // Rate limiting: general API (per IP, generous)
  if (pathname.startsWith("/api/")) {
    const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "unknown";
    const rl = rateLimit(`api:${ip}`, 120, 60_000);
    if (!rl.allowed) {
      return applyCors(req, NextResponse.json(
        { error: "Too many requests. Try again later." },
        { status: 429, headers: { "Retry-After": String(rl.retryAfter) } }
      ));
    }
  }

  const isPublicPath = PUBLIC_PATHS.includes(pathname);
  const isPublicPrefix = PUBLIC_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );

  if (isPublicPath || isPublicPrefix) {
    return applyCors(req, nextWithNonce(req, nonce));
  }

  // Check session token from cookie
  const token = req.cookies.get("session-token")?.value;
  const session = token ? await verifyToken(token) : null;

  if (session) {
    // Role-based guard for admin areas
    const role = String(session.role || "").toLowerCase();
    const isAdmin = role === "admin" || role === "superadmin";
    if (pathname.startsWith("/admin") || pathname.startsWith("/api/admin")) {
      if (!isAdmin) {
        if (isApi) {
          return applyCors(req, NextResponse.json({ error: "Forbidden" }, { status: 403 }));
        }
        return applyCors(req, NextResponse.redirect(new URL("/", req.url)));
      }
    }
    // Superadmin-only console
    if (pathname.startsWith("/admin/customers") || pathname.startsWith("/api/admin/customers")) {
      if (role !== "superadmin") {
        if (isApi) {
          return applyCors(req, NextResponse.json({ error: "Forbidden" }, { status: 403 }));
        }
        return applyCors(req, NextResponse.redirect(new URL("/admin/modules", req.url)));
      }
    }
    return applyCors(req, nextWithNonce(req, nonce));
  }

  if (isApi) {
    if (isPublicApi(pathname)) {
      return applyCors(req, nextWithNonce(req, nonce));
    }
    // API endpoints return JSON 401 instead of redirecting to the login page.
    return applyCors(req, NextResponse.json({ error: "Unauthorized" }, { status: 401 }));
  }

  const loginUrl = new URL("/login", req.url);
  loginUrl.searchParams.set("callbackUrl", req.nextUrl.pathname + req.nextUrl.search);
  return applyCors(req, NextResponse.redirect(loginUrl));
}

export const config = {
  // Static assets (public/) และ common files ต้อง bypass middleware
  // ไม่เช่นนั้นไฟล์เช่น /logo.png ที่ไม่มี session จะโดน redirect ไป login
  // ทำให้ logo/รูปภาพไม่แสดงผล
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|sitemap.xml|robots.txt|.*\\.(?:png|jpe?g|gif|webp|svg|ico|css|js|mjs|woff2?|ttf|map|pdf)$).*)",
  ],
};