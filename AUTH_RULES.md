# Authentication System Rules
## มาตรฐานบังคับ

### ❌ FORBIDDEN (ห้ามใช้เด็ดขาด)
1. **next-auth library** - ทุก version (v4, v5, beta)
2. **./middleware.ts** - ห้ามสร้าง/ใช้
3. **next-auth/react** - ห้าม import (useSession, signIn, signOut)
4. **useSession() hook** - ห้ามใช้ใน component ใดๆ

### ✅ MANDATORY (ต้องใช้เท่านั้น)
1. **./proxy.ts** - สำหรับ route protection เท่านั้น
2. **Custom JWT** ด้วย `jose` library (ไม่ใช่ jsonwebtoken)
3. **bcryptjs** - สำหรับ password hashing
4. **Cookie**: `session-token` (`httpOnly`, `sameSite=lax`, `secure` in production)
5. **JWT secret**: set `NEXTAUTH_SECRET`; current auth code also accepts `AUTH_SECRET` as a fallback. Never use a hard-coded or development fallback.

### 📁 PROTECTED FILES
ห้ามแก้ไขไฟล์เหล่านี้โดยไม่ได้รับอนุญาต:
- `lib/auth.ts`
- `proxy.ts`
- `app/api/login/route.ts`
- `app/api/logout/route.ts`
- `components/Providers.tsx`

### 🌐 PUBLIC PATHS (ไม่ต้อง login)
- /login
- /register
- /api/login
- /api/logout
- /api/auth/*

รายการ public หมายถึง `proxy.ts` ไม่บังคับ session ก่อนส่งคำขอต่อเท่านั้น ไม่ได้ยกเว้นการตรวจสิทธิ์ใน route handler; endpoint ที่ต้องใช้ตัวตนต้องตรวจ session หรือ service credential เอง

### 🔐 AUTH FLOW
1. Login page → POST /api/login
2. API ตรวจสอบ password ด้วย bcrypt
3. สร้าง JWT ด้วย jose (หมดอายุ 1 วัน)
4. ตั้งค่า cookie "session-token"
5. `proxy.ts` ตรวจสอบ JWT สำหรับ route ที่ต้อง login
6. หน้าเว็บที่ไม่มี session หรือ token ไม่ถูกต้อง → redirect ไป `/login`; API ที่ไม่มี session ตอบ `401` แบบ JSON
7. Logout → POST `/api/logout` เพื่อลบ cookie

### 🚫 NO CROSS-SITE LOGIN (NO SSO)
ระบบนี้ **ไม่มี SSO** และไม่มีการล็อกอินข้ามเว็บระหว่าง Core กับโมดูล:
- Core, Service, Retail, Rental, Pharmacy, Hotel และ F&B ต่างมีหน้า login/register และออก session cookie ของตัวเอง
- ทุกแอปใช้ฐานข้อมูล PostgreSQL ร่วมกัน (Neon สำหรับ Dev และ Production ที่ deploy จริง) แต่การยืนยันตัวตนแยกกันต่อแอป ไม่มีการส่ง token ข้ามโดเมน
- คอลัมน์ `core_user_id` ที่มีอยู่ในฐานข้อมูลถูกเก็บไว้เป็นข้อมูลเดิม แต่ไม่มี flow ใดใช้งานแล้ว
- ห้ามเพิ่ม SSO, token exchange, JWKS หรือ callback ข้ามแอปกลับเข้ามาโดยไม่ได้รับคำสั่งจากเจ้าของ

### 📝 CLIENT COMPONENT PATTERN
```tsx
// ✅ ถูกต้อง: รับ userRole จาก Server Component
export default function MyComponent({ userRole }: { userRole?: string }) {
  // ใช้ userRole ได้เลย
}

// ❌ ผิด: ห้ามใช้ useSession
const { data: session } = useSession(); // BANNED!
```

### 🚪 LOGOUT PATTERN
```tsx
// ✅ ถูกต้อง
<button onClick={async () => {
  await fetch('/api/logout', { method: 'POST' });
  window.location.href = '/login';
}}>
  Logout
</button>
```

### 🔑 PASSWORD RESET FLOW (2026-11-20)
1. Login page "ลืมรหัสผ่าน?" → inline forgot form → POST `/api/auth/forgot-password` { email }
2. API ค้นหา user; ถ้ามี จะสร้าง signed JWT reset token (หมดอายุ 1 ชม) และส่งอีเมลผ่าน Gmail SMTP (GMAIL_FROM / GMAIL_APP_PASSWORD)
2a. ฐาน URL ของลิงก์ reset มาจาก `NEXTAUTH_URL` (canonical HTTP(S) URL ผ่าน `lib/password-reset-url.ts` — ห้ามอ่าน `Host`/forwarded headers จาก request); ถ้าไม่ตั้งค่า route จะ fail fast
3. ตอบ generic message เสมอ (ไม่เปิดเผยว่าอีเมลมี/ไม่มี)
4. อีเมลลิงก์ → `/login?reset=<token>` → หน้า reset form → POST `/api/auth/reset-password` { token, password, confirmPassword }
5. API verify JWT + user → hash password ใหม่ด้วย bcrypt
- Endpoints อยู่ใต้ `/api/auth/*` จึง public ตาม proxy.ts โดยอัตโนมัติ
- หน้า `/login` รองรับ query `?reset=<token>` และ mode forgot/reset ภายในหน้าเดียว (ไม่ต้องแก้ proxy.ts)

---
**Created**: 2024-04-17
**Status**: Required project authentication rules; update this document when the implementation contract changes.
