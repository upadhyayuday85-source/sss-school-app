# S.S.S. Inter College — School Management App
Daha (Baghpat) • Logo on landing page • English UI

## Run locally
```bash
cd workspace/sss-school-app
npm install
npm start        # http://localhost:4100
npm test         # role/access + clean-start tests
```
Requires Node 22+. **Database:** if `DATABASE_URL` is set, the app uses **Postgres (Neon)** via `pg` — persistent school data, tables + principal + notices auto-created on first request. Without `DATABASE_URL` it falls back to local SQLite (`node:sqlite`, `school.db` file) for dev/tests. Either way first run seeds **only the principal admin account + real school notices** (no demo students/teachers/classes/fees/marks); legacy demo rows are purged on startup. Tests always run on the SQLite fallback.

## Principal login (change password before sharing)
| Role | Username | Password |
|---|---|---|
| Principal/Admin | principal | admin123 |

No demo teacher/student accounts exist. Principal adds classes first (Classes tab), then
teachers and students — each gets an auto username + unique temporary password (login slip),
changed compulsorily at first login.

## Roles & modules
- **Principal/Admin:** full data — students, teachers, classes, fees, attendance, marks, notices, approve/reject teacher class-access requests (limited time, default 24h).
- **Teacher:** only own class students/attendance/marks; request other class → principal approves → access expires automatically.
- **Student/Parent:** username/password, sees only own profile, fees, attendance, marks, notices. Server returns 403 for other students.
- Modules: Students, Teachers, Classes, Fees, Attendance, Marks, Notices, Access Requests.

## Security
scrypt-hashed passwords, httpOnly session cookie (token hashed in DB), CSRF token on writes, login rate-limit, role + class checks on every server endpoint, security headers. Production: HTTPS only (Secure cookie auto with NODE_ENV=production), change the principal password, backup DB.

## Website + Download App / APK plan
1. **Now:** Landing page has school logo/name, **Download App** button (placeholder message + Add to Home Screen tip) and Login. PWA manifest + service worker included — phone browser se "Add to Home Screen" = app jaisa icon.
2. **APK without Play Store:** Wrap same web app with **Capacitor**: `npm i @capacitor/core @capacitor/cli @capacitor/android`, `npx cap init`, point `webDir` to hosted URL/`public`, `npx cap add android`, build signed APK/AAB in Android Studio. Host APK file on website; Download button links to `/downloads/sss-app.apk`. Users allow "Install unknown apps" once.
3. **Hosting:** Set `DATABASE_URL` (Neon Postgres connection string) + `SESSION_SECRET` in Vercel/Render env — data then persists across redeploys. Without `DATABASE_URL` the SQLite fallback is ephemeral on serverless (`/tmp`).
4. Later optional: Play Store listing (one-time fee), push notifications, fee receipts PDF, Excel import of students.

## Files
- `server.js` API + auth + clean seed (principal + real notices only) • `public/index.html` landing+login+app • `public/logo.jpeg` school logo
- `preview-landing.png`, `preview-dashboard.png` preview images for showing Uday (rendered mock of the live screens; no headless browser in this VM)
- `test.js` automated access tests

## Website polish (21 items, 30 Dec 2026)
Custom 404, favicon/app icons (192/512/maskable/apple-touch), loading skeletons + empty states,
toast notifications, reduced-motion support, OG/Twitter social image (`public/og-image.jpg` 1200x630),
privacy-safe conversion tracking (anonymous daily aggregates in `conversion_events`, only after analytics
consent, no external tracker), cookie consent banner + preferences panel, security headers
(CSP/HSTS-on-HTTPS/frame/referrer/permissions/COOP/CORP), contact form, unique per-view titles/meta,
Open Graph, `/sitemap.xml`, `/robots.txt`, canonical tags, Schema.org School/WebSite/BreadcrumbList
JSON-LD, breadcrumb UI, internal linking (header/footer/cards), WebP logo (`logo.webp`, JPEG fallback;
AVIF encoder not available in build env), lazy loading (hero eager+fetchpriority, 404 logo lazy),
font optimization (system font stack, no webfont download).

### Config needed for live domain / email
- `SITE_URL=https://your-domain` — canonical, OG URLs, sitemap, robots, schema. Without it the
  request origin is used automatically.
- `CONTACT_EMAIL=school@example.com` — shown as mailto fallback on the contact form.
- `CONTACT_WEBHOOK_URL=https://...` — optional; contact submissions are POSTed as JSON there
  (e.g. an email-service webhook) and marked `sent`. Without it they stay `queued` in the
  `contact_messages` outbox and the principal can read them at `GET /api/contact`.
  No SMTP credentials are stored in code.
- Conversion counts: principal-only `GET /api/events`.

## School info (from https://sssintercollage.odoo.com/, added 30 Dec 2026)
- S.S.S. Inter College, Daha, Bagpat, UP — UDISE Code 09084113734
- Principal: Acharya Vikrant Kaushik (9084911638) • Manager: Shri Madan Singh (7037774796)
- Phones: 9084911638, 9084867012, 8865908022, 7037774796 • Admission Helpline: 8865908022
- Email as displayed on school site: sssintercollege2026gmail.com@gmail.com
  ⚠️ Looks odd (double "gmail.com") — verify with school before relying on it. It is now the
  default `CONTACT_EMAIL` in server.js and hardcoded in the contact section (no placeholder).
- Classes 6–12 • Streams: Science (PCM/PCB), Arts, Commerce • UP Board, Prayagraj
- Office hours: Monday–Saturday, 9 AM – 2 PM
- Notices seeded (once, by title): Christmas closed 25/12/2026; Class 10 & 12 pre-board
  2–16 Jan 2027; practicals 11–28 Jan 2027. Also shown on landing "Latest Notices" card.

## Documents (syllabus / datesheet / notices)
- Documents tab: Principal uploads for any class or school-wide (All Classes); teacher uploads only for own class; student/parent sees/downloads own class + school-wide documents.
- PDF/JPG/PNG only, max 10MB, verified by magic bytes (renamed files rejected). Stored base64 in the database (no filesystem needed).
- Storage: with `DATABASE_URL` set (Neon Postgres) documents persist across redeploys. Without it, the SQLite fallback on Vercel lives in `/tmp` (ephemeral) — set `DATABASE_URL` before real school use.

## Student / Staff Login Slips (temporary passwords)
- Principal jab student ya teacher add karta hai, username auto banta hai (student: `fullname.roll`, teacher: `fullname.teacher`, duplicate par counter suffix) aur har account ka **alag random 10-char temporary password** generate hota hai.
- Temporary password **sirf ek baar** creation par dikhta hai (printable Login Slips list, page refresh ke baad gayab) — plain text DB me store nahi hota, sirf scrypt hash.
- `must_change_password=1`: first login par Change Password screen aati hai, dashboard/API server-side blocked (403) jab tak naya password (min 8 chars, letters+numbers, temporary se alag) set na ho. `POST /api/change-password` validate karta hai.
- Slip kho jaye to Principal Students/Teachers tab se **Reset Password** kar sakta hai — naya temporary password, purana password aur purane sessions band.
- **Accounts tab (Principal only):** sab accounts ek list me — name, username, role, class, phone (agar stored hai), password status (Change pending / Changed), search ke saath. Password hashed hai, isliye original password dikh hi nahi sakta; bhool jaye to wahi se **Reset Password** — naya temporary password sirf ek baar dikhega (printable slip), first login par change compulsory. Principal ka apna account list se reset nahi hota.
- Aadhaar ya sabka same password (ADMIN) kabhi mat rakho.

## Session persistence fix (Vercel)
- Pehle sessions SQLite DB me the; Vercel serverless par har instance ka apna `/tmp` DB hota hai, isliye reload par login gayab aur dashboard tabs khali reh jate the.
- Ab session **stateless signed cookie** (HMAC) hai — instance/DB reset par bhi login bana rehta hai; password change/reset par `session_version` badhkar purane sessions invalid ho jate hain. Tabs bhi classes fetch se pehle render hote hain.
- **Zaroori:** Vercel env me `SESSION_SECRET` (lambi random string) set karo aur stable rakho — production me fallback nahi hai, env missing/placeholder ho to app start hi nahi hoga (dev/tests ke liye hi local fallback hai).
- **Database:** `DATABASE_URL` set karne par Neon Postgres use hota hai — data (students/fees/documents) redeploy/restart par bhi safe rehta hai. Bina `DATABASE_URL` ke SQLite fallback hai, jo Vercel par `/tmp` me ephemeral hai.

## Admission Application form
- Public form on landing + `/admission` (nav/hero "Apply for Admission"): student name, class applying for (6–12 select), parent/guardian name, phone, email, previous school, message, **student photo (mandatory, JPG/PNG ≤5MB), Aadhaar number + Aadhaar card upload (mandatory, number Verhoeff-validated, card photo/PDF ≤5MB), PAN number + PAN card upload (optional)**.
- `POST /api/admission-applications` — required-field, phone (10–15 digits) and email validation, honeypot field, rate limit 5 stored submissions/hour/IP. Stored in `admission_applications`.
- Principal sees all applications in the **Applications tab** (`GET /api/admission-applications`, principal only; teacher/student 403) with tap-to-call phone, email status, photo thumbnail, masked Aadhaar/PAN and View Photo/Aadhaar Card/PAN Card links (`GET /api/admission-applications/:id/files/:kind`, principal only). Files and full Aadhaar/PAN numbers are stored AES-256-GCM encrypted (key from `SESSION_SECRET` — keep it stable or old docs become unreadable); lists/webhook only ever carry masked numbers. Dashboard shows an Applications count.
- Email notification to the school email (`CONTACT_EMAIL`): if `CONTACT_WEBHOOK_URL` is set, the application is POSTed there as JSON (`to`, `subject`, all fields, plain `text`) and `email_status` becomes `sent` on success. Without a webhook — or if it fails — status stays **`queued` (outbox)** and the UI says so clearly; it is never claimed as emailed. Set `CONTACT_WEBHOOK_URL` (email-service webhook) for actual delivery to the school mailbox.

## Android APK
- `public/downloads/sss-school-app.apk` — WebView app wrapping https://sss-school-app.vercel.app/, icon = school logo, package `com.sssintercollege.app`, v1.0, min Android 7 (API 24).
- Download App button downloads it; users must allow "Install from this source" (not Play Store).
- Rebuild: `bash android-app/build-apk.sh` (needs JDK 17 + Android build-tools 34 in `~/workspace/.android-tools`). Signing keystore `android-app/release.keystore` is gitignored — keep it safe; future updates must use the same key or phones will refuse to update.

## Reliability / ops (32-checklist)
- **Structured logging:** har request ek JSON log line (`http_request`: request_id, method, route, status, duration_ms, rolling `p95_ms` last 500 requests) — body/query/secret kabhi log nahi hota. Slow request (>1s) `warn` level par aata hai.
- **Compression:** HTML/JSON/text responses Brotli (preferred) ya gzip, jab client `Accept-Encoding` bheje; images/PDF/APK pass-through.
- **Idempotency:** POST forms `Idempotency-Key` bhejte hain (double-tap in-flight dedupe + network-fail retry par same key 60s). Server pehla successful response DB me (redacted — temp password/CSRF kabhi store nahi) 24h rakhta hai aur retry par replay karta hai; same key + alag body = 409. Login/logout/password-change/events excluded.
- **Layout shift / transitions:** reserved image/view space, stable scrollbar, view fade-rise; `prefers-reduced-motion` par motion band.
- **Backups:** code me nahi — Neon platform backups par nirbhar; Neon console me backup/branch setting verify karo. Rollback Vercel deployment se; DB transactions abhi nahi hain.
