#!/usr/bin/env node
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import https from "node:https";

const required = ["TLS_CERT_FILE", "TLS_KEY_FILE", "CLIENT_CA_FILE", "CLIENT_CRL_FILE", "CORE_UPSTREAM_URL", "INTL_SYNC_GATEWAY_SECRET"];
for (const name of required) {
  if (!process.env[name]) throw new Error(`Missing required environment variable: ${name}`);
}

const secret = process.env.INTL_SYNC_GATEWAY_SECRET;
if (secret.length < 32) throw new Error("INTL_SYNC_GATEWAY_SECRET must be at least 32 characters");

const upstream = new URL(process.env.CORE_UPSTREAM_URL);
if (upstream.protocol !== "https:" && process.env.INTL_SYNC_ALLOW_INSECURE_UPSTREAM !== "true") {
  throw new Error("CORE_UPSTREAM_URL must use HTTPS outside an explicit local PoC");
}

const MAX_BODY_BYTES = 2 * 1024 * 1024;
const RATE_LIMIT_PER_MINUTE = 120;
const rateWindow = new Map();
const allowedPath = /^\/api\/intl-sync\/(?:poll-queue|push|token\/(?:rotate|confirm|revoke))$/;

function isRateLimited(fingerprint) {
  const now = Date.now();
  const hits = (rateWindow.get(fingerprint) ?? []).filter((hit) => now - hit < 60_000);
  hits.push(now);
  rateWindow.set(fingerprint, hits);
  return hits.length > RATE_LIMIT_PER_MINUTE;
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    request.on("data", (chunk) => {
      if (tooLarge) return;
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => {
      if (tooLarge) {
        reject(Object.assign(new Error("request body too large"), { statusCode: 413 }));
        return;
      }
      resolve(Buffer.concat(chunks));
    });
    request.on("error", reject);
  });
}

function sendJson(response, statusCode, body) {
  response.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  response.end(JSON.stringify(body));
}

const server = https.createServer({
  cert: readFileSync(process.env.TLS_CERT_FILE),
  key: readFileSync(process.env.TLS_KEY_FILE),
  ca: readFileSync(process.env.CLIENT_CA_FILE),
  crl: readFileSync(process.env.CLIENT_CRL_FILE),
  requestCert: true,
  rejectUnauthorized: true,
  minVersion: "TLSv1.2",
}, async (request, response) => {
  try {
    const pathname = new URL(request.url || "/", "https://gateway.invalid").pathname;
    if (request.method !== "POST" || !allowedPath.test(pathname)) {
      return sendJson(response, 404, { error: "not_found" });
    }

    const socket = request.socket;
    const certificate = socket.getPeerCertificate();
    const branchId = String(certificate.subject?.CN || "");
    const fingerprint = String(certificate.fingerprint256 || "").replaceAll(":", "").toLowerCase();
    if (!socket.authorized || !/^[a-zA-Z0-9._-]{1,64}$/.test(branchId) || !/^[a-f0-9]{64}$/.test(fingerprint)) {
      return sendJson(response, 401, { error: "client_certificate_required" });
    }
    if (isRateLimited(fingerprint)) {
      return sendJson(response, 429, { error: "rate_limited" });
    }

    const body = await readBody(request);
    const timestamp = String(Date.now());
    const canonical = `${timestamp}\nPOST\n${pathname}\n${branchId}\n${fingerprint}\n${body.toString("utf8")}`;
    const signature = createHmac("sha256", secret).update(canonical).digest("hex");
    const target = new URL(pathname, upstream);
    const headers = {
      "content-type": request.headers["content-type"] || "application/json",
      "content-length": String(body.length),
      "x-intl-gateway-branch": branchId,
      "x-intl-gateway-fingerprint": fingerprint,
      "x-intl-gateway-timestamp": timestamp,
      "x-intl-gateway-signature": signature,
    };
    const branchToken = request.headers["x-branch-sync-token"];
    if (typeof branchToken === "string") headers["x-branch-sync-token"] = branchToken;

    const upstreamResponse = await fetch(target, {
      method: "POST",
      headers,
      body,
      redirect: "error",
    });
    const responseBody = Buffer.from(await upstreamResponse.arrayBuffer());
    response.writeHead(upstreamResponse.status, {
      "content-type": upstreamResponse.headers.get("content-type") || "application/json",
      "content-length": String(responseBody.length),
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    });
    response.end(responseBody);
  } catch (error) {
    const statusCode = Number(error?.statusCode) || 502;
    if (!response.headersSent) sendJson(response, statusCode, { error: statusCode === 413 ? "request_too_large" : "gateway_error" });
    else response.destroy();
    if (statusCode !== 413) console.error("[intl-sync-gateway]", error instanceof Error ? error.message : "unknown error");
  }
});

server.listen(Number(process.env.GATEWAY_PORT || 8443), process.env.GATEWAY_HOST || "0.0.0.0", () => {
  console.log(`INTL mTLS gateway listening on ${process.env.GATEWAY_HOST || "0.0.0.0"}:${process.env.GATEWAY_PORT || 8443}`);
});
