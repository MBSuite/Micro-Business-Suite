/**
 * Base URL สำหรับลิงก์ reset ของ flow รีเซ็ตรหัสผ่าน (Micro-Business-Suite).
 *
 * ใช้เฉพาะ `NEXTAUTH_URL` (canonical HTTP(S) URL) — ห้ามอ่าน
 * `Host` / `x-forwarded-host` / `x-forwarded-proto` จาก request เพราะ
 * header ที่ผู้โจมตีส่งมา ทำให้ลิงก์ reset อาจถูกส่งไปยัง host ของผู้โจมตีได้
 * ถ้า `NEXTAUTH_URL` ไม่ได้ตั้งค่าหรือไม่ canonical → throw (fail fast)
 */

export function getPasswordResetBaseUrl(configuredUrl = process.env.NEXTAUTH_URL): string {
  const value = configuredUrl?.trim();
  if (!value) {
    throw new Error("FATAL: NEXTAUTH_URL is not configured.");
  }

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("FATAL: NEXTAUTH_URL must be an absolute URL.");
  }

  if (
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    !url.hostname ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new Error("FATAL: NEXTAUTH_URL must be a canonical HTTP(S) URL.");
  }

  const basePath = url.pathname.replace(/\/+$/, "");
  return `${url.origin}${basePath}`;
}
