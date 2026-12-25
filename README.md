<div align="center">

# Akai School Management System (School ERP)

**Multi-Tenant Cloud SaaS & Self-Hosted Standalone School ERP + Public School Website**

<p>
  <a href=".github/workflows/ci.yml">
    <img src="https://img.shields.io/github/actions/workflow/status/Akai-Abd/School-Management-System/ci.yml?branch=main&style=for-the-badge&logo=githubactions&logoColor=white&label=CI" alt="CI Status" />
  </a>
  <a href="tsconfig.base.json">
    <img src="https://img.shields.io/badge/TypeScript-5.x-3178C6?style=for-the-badge&logo=typescript&logoColor=white" alt="TypeScript" />
  </a>
  <a href="apps/web/package.json">
    <img src="https://img.shields.io/badge/React-18-61DAFB?style=for-the-badge&logo=react&logoColor=black" alt="React" />
  </a>
  <a href="apps/api/prisma/schema.prisma">
    <img src="https://img.shields.io/badge/Prisma-PostgreSQL_16-2D3748?style=for-the-badge&logo=prisma&logoColor=white" alt="Prisma + PostgreSQL" />
  </a>
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/License-MIT-10B981?style=for-the-badge" alt="MIT License" />
  </a>
</p>

<p>
  <a href="#-architecture">Architecture</a> •
  <a href="#-security--isolation">Security</a> •
  <a href="#-tech-stack">Tech Stack</a> •
  <a href="#-quick-start">Quick Start</a> •
  <a href="#-roadmap">Roadmap</a> •
  <a href="School%20Management%20System.md">PRD</a>
</p>

</div>

---

> [!NOTE]
> **Project Status — Phases 0–10 + Security Hardening, Multi-Driver Transport & Operational Portals Implemented & Verified**
> Full modular-monolith ERP covering Core Admin, RBAC & Record-Level Scoping (`teacher`/`student`/`parent`, including scoped `/dashboards/summary`), User Invitations (`/accept-invite`) & Direct User Creation, Academics, Student & Staff Attendance, Timetable, Exams/Online Exams, Homework, Fees (`pdfkit` + `exceljs` + bulk invoicing/reminders + concurrent row-locking), Staff Payroll & Payslip PDFs, Double-Entry Accounting (reconciled journal reversals), Library, Transport (stop-wise monthly fees, multi-driver route assignments & driver-scoped boarding attendance reads/writes), Hostel, BullMQ Notifications (Resend/Email & Twilio/SMS adapters), SSR School Website (`Home`, `Classes`, `Our Teachers`, `News & Notices`, `Events`, `Admissions` + conversion to student, `Gallery`, `Pricing`, `Contact Us`, public light/dark toggle + `/website` CMS), Auth & Password Reset UI, Dark/Light Theme Toggle, SaaS Platform Onboarding & Plan/School CRUD, Plan Quotas, 7-Day Read-Only Grace Period, Support Access Grant Switching, WhatsApp Checkout & ECDSA P-256 License Management (free-plan self-activation retained; Razorpay removed), Cloudflare Workers Web Proxy, Startup Additive Schema Runner, and PostgreSQL `FORCE ROW LEVEL SECURITY` (`0001`–`0011`). Full specification: [School Management System.md](School%20Management%20System.md).

---

## ✨ Why This Architecture

| Capability | Design |
|---|---|
| **Dual Deployment (`APP_MODE`)** | One codebase runs as **Cloud SaaS** (`saas`, multi-school) or **Standalone** (`standalone`, single-school self-hosted). |
| **Defense-in-Depth Isolation** | Composite foreign keys `(school_id, entity_id)` + mandatory `forTenant(schoolId)` Prisma client extension (with PostgreSQL RLS hardening in Phase 6). |
| **Hardened Auth & Sessions** | `Argon2id` hashing, HTTP-only `SameSite=Lax` PostgreSQL sessions, per-session `X-CSRF-Token`, `Origin` checks, and `active_school_id` switching. |
| **Interchangeable Storage** | Unified `StorageAdapter` for local disk or S3-compatible object storage with magic-byte MIME validation (SVG/HTML blocked). |
| **Contract-First API** | Shared `@school-erp/contracts` Zod schemas driving both request validation and **OpenAPI 3.1** docs (`/docs`, `/openapi.json`). |

---

## 🏗 Architecture

```mermaid
flowchart LR
  Web["React 18 + Vite + Bootstrap 5<br/>(apps/web)"] -->|"Cookie Session + X-CSRF-Token"| API["Express Modular Monolith<br/>(apps/api)"]
  Contracts["Shared Zod Contracts<br/>(packages/contracts)"] -.-> Web
  Contracts -.-> API
  API -->|"forTenant(schoolId) + Composite FKs"| PG[("PostgreSQL 16")]
  API -->|"BullMQ Queues"| Redis[("Redis 7")]
  API -->|"StorageAdapter"| Storage["Local Disk / S3 Bucket"]
```

---

## 🛡 Security & Isolation

- **Multi-School Safe Roles & Record Scoping:** `user_roles` is bound to `(school_membership_id, school_id, role_id)`—preventing privilege bleed across schools; `seedDefaultRolesForSchool` seeds default permissions for all 7 school roles on onboarding, while `resolveRecordScope` isolates `teacher`, `student`, and `parent` access to assigned sections and own/linked students across students, attendance, homework, and fees.
- **SQL-Level Tenant Isolation & Concurrency:** `forTenant(schoolId)` injects `schoolId` into `WHERE` predicates on `update`/`delete`/`upsert`, `SELECT ... FOR UPDATE` prevents concurrent fee payment races, and `/api/v1` + `/api/v1/auth/*` enforce `express-rate-limit` throttling and MFA failure lockout.
- **No Trust in Client Uploads or Exports:** Magic-byte inspection allows only `PNG`, `JPEG`, `WebP`, and `PDF`; private downloads enforce `Content-Disposition: attachment` or short-lived S3 signed URLs; Excel exports neutralize formula-injection cells (`=`, `+`, `-`, `@`).
- **Atomic School Sequences:** `document_sequences` generates race-free, school-scoped prefixes (`ADM-`, `EMP-`, `INV-`, `RCP-`, `JRN-`).
- **Fail-Fast Config:** Startup Zod validation rejects unsafe production defaults (`SESSION_SECRET`) and missing S3 credentials when `STORAGE_DRIVER=s3`; `ENABLE_EMBEDDED_WORKER` allows separating API and BullMQ worker processes.
- **Hardened Public SSR & Forms:** Self-hosted static assets (`/public/assets/*`) satisfy strict Helmet CSP, fixed-point `sanitizeRichHtml` strips nested XSS tags/handlers/entity-encoded URIs, and public Admissions/Contact POSTs enforce rate limiting, same-origin checks, and allowlisted error codes.
- **PostgreSQL Row-Level Security (RLS) & Additive Boot Schema:** Migrations `0004`–`0006`, `0008`, and `0011` enforce `FORCE ROW LEVEL SECURITY` scoped by `app.current_school_id` across tenant, payroll, and route-driver tables; startup `ensureAdditiveSchema()` guarantees additive billing, payroll, licensing, transport-stop, and multi-driver columns/tables exist on boot.
- **SaaS Quotas, Grace Period & ECDSA P-256 Licensing:** `assertSchoolQuota` enforces `maxStudents` and `maxStaff` inside creation and admission-conversion transactions; expired/`past_due` SaaS schools enter a 7-day read-only grace period (with banner) before full operational blocking (retaining `/api/v1/billing` for renewal); platform admins can switch into schools via active `support_access_grants`; paid plans are handled via WhatsApp plan requests and ECDSA P-256 (`prime256v1`) `SMS-INST-` / signed `SMS-DEACT-` license issuing, advisory-locked replay-protected activation, and atomic transfer (`0009`), while `POST /api/v1/billing/checkout` activates free plans only (Razorpay endpoints and env vars removed; legacy `0007` DB columns retained intact for compatibility).

---

## 🌐 Akai Public Website, Theme & Auth Experience

- **Smart Root Routing (`/`):** Unauthenticated visitors opening `http://localhost:5173/` are routed to the active school's SSR landing page (`/public` → `/public/demo-school`); authenticated users open the grouped dark-sidebar Akai Dashboard (SaaS Superadmins route to `/platform` after login).
- **Public Pages:** `Home`, `About`, `Academics`, `Classes` (student counts, sections, subjects), `Our Teachers` (designation, specialization, qualifications, experience—zero contact PII), `Admissions` (online application form stored in `admission_applications`), `Events`, `News & Notices` (`/news`), `Gallery`, `Pricing` (published SaaS plans & WhatsApp checkout links), and `Contact Us` (inquiries stored in `contact_inquiries`).
- **Website Manager (`/website`):** Admin CMS to update Hero/Contact settings, publish pages/news/events, review Admission Applications (including one-click conversion into enrolled `Student` + `Guardian` records), and manage Contact Inquiries.
- **Dark Mode, Payroll & Permission-Guarded UI:** Light/dark theme switcher (`ThemeToggle` in ERP shell and `#public-theme-toggle` / `public-theme.js` on public SSR pages via `data-bs-theme`, persisted in `localStorage`), mobile-responsive navigation & subscription grace/blocked banner, permission-guarded actions (`can(...)`) across portals, Staff editing & Payroll/Payslip PDFs (`/staff`), Transport stop monthly fees, multi-driver routes & driver-scoped boarding attendance (`/transport`), Student/Parent portal with fee invoices, report card PDFs & transport card, User invites/direct creation (`/settings?tab=users` & `/accept-invite`), and SaaS Billing / Plan & School CRUD / WhatsApp & ECDSA License Console (`/settings?tab=billing` & `/platform`).
- **Authentication:** `/login` (password toggle, `Remember me` 30-day session, MFA TOTP prompt & failure lockout), `/forgot-password`, `/reset-password`, `/accept-invite`, and configurable 9-role **Quick Sign In** (`Superadmin`, `Admin`, `Teacher`, `Parent`, `Student`, `Accountant`, `Librarian`, `Driver`, `Hostel` — gated by `ENABLE_DEMO_QUICK_SIGNIN=true`, `false` by default).

---

## 🧰 Tech Stack

| Layer | Technologies |
|---|---|
| **Frontend** | React 18 • Vite 7 • TypeScript • Bootstrap 5 (Light/Dark) • React Router • TanStack Query • React Hook Form • Zod • Cloudflare Workers (`@cloudflare/vite-plugin`) |
| **Backend** | Node.js 22+ • Express • TypeScript • Prisma ORM • Zod • Argon2id • Pino • BullMQ • WhatsApp Billing & ECDSA P-256 Licensing • Resend / Twilio / Webhook Adapters |
| **Data & Queue** | PostgreSQL 16 • Redis 7 |
| **Storage & Docs** | Local / AWS S3 SDK (`@aws-sdk/client-s3`) • OpenAPI 3.1 (`zod-to-openapi` + Swagger UI) |
| **Testing & CI** | Vitest • Supertest • GitHub Actions |

---

## 📂 Workspace Layout

<details>
<summary>Explore monorepo structure</summary>

```text
school-erp/
├── apps/
│   ├── api/
│   │   ├── prisma/
│   │   │   ├── migrations/
│   │   │   │   ├── 0001_phase0_partial_indexes/
│   │   │   │   ├── 0002_phase1_partial_indexes/
│   │   │   │   ├── 0003_phase4_partial_indexes/
│   │   │   │   ├── 0004_phase6_rls/
│   │   │   │   ├── 0005_phase7_admission_applications/
│   │   │   │   ├── 0006_phase7_contact_inquiries/
│   │   │   │   ├── 0007_phase8_razorpay_billing/
│   │   │   │   ├── 0008_phase9_payroll/
│   │   │   │   ├── 0009_whatsapp_licensing/
│   │   │   │   ├── 0010_transport_stop_fee/
│   │   │   │   └── 0011_route_drivers_and_indexes/
│   │   │   ├── schema.prisma
│   │   │   └── seed.ts         # Standalone bootstrap + dev demo accounts & showcase seed
│   │   ├── Dockerfile
│   │   ├── public/assets/      # Self-hosted theme CSS, Bootstrap Icons, public-theme.js & Akai SVGs
│   │   └── src/
│   │       ├── config/         # Fail-fast Zod environment loader
│   │       ├── lib/            # Prisma forTenant + nextDocumentNumber, ensureSchema, rbacSeed, scope, subscription quotas/grace, ECDSA/HMAC license, messaging, pdfkit, storage, OpenAPI, errors
│   │       ├── middleware/     # Auth, CSRF, tenant scope, RBAC permissions, module guards
│   │       └── modules/        # Modular monolith feature slices (auth, academic, billing, payroll, platform, website, ...)
│   └── web/
│       ├── cloudflare.config.ts # Cloudflare Workers SPA + API/SSR proxy config
│       ├── public/assets/      # Akai SVG logo & favicon
│       └── src/
│           ├── api/            # Typed fetch client with CSRF injection
│           ├── components/     # Grouped Akai sidebar shell (AppLayout), ThemeToggle & UI states
│           ├── context/        # Auth, quick-signin, logout & active school switcher
│           ├── features/       # Auth, Dashboard, Academic, Operations, Finance, Website CMS, Platform, Settings
│           ├── styles/         # Shared Akai stylesheet (theme.css + dark mode)
│           └── worker.ts       # Cloudflare Worker proxying /api, /public, /healthz, /readyz
├── packages/
│   └── contracts/              # Shared Zod DTOs & permission constants (TS Project References)
├── docker/
│   ├── docker-compose.yml      # Optional PostgreSQL 16 + Redis 7 containers
│   └── docker-compose.prod.yml # Production API + PostgreSQL 16 + Redis 7 stack
└── .github/workflows/ci.yml
```

</details>

---

## 🚀 Quick Start

### 1. Prerequisites
- **Node.js** `>= 22` and **pnpm** `9+`
- **PostgreSQL 16+** & **Redis 7+** (either installed natively via `apt`/OS package or via **Docker Compose**)

### 2. Run Locally

```bash
# Install dependencies
pnpm install

# Configure environment variables (set ENABLE_DEMO_QUICK_SIGNIN=true for dev demo accounts/quick-signin)
cp .env.example .env

# Option A: Native PostgreSQL + Redis (ensure role/db `school_erp` matches .env; grant `school_erp_app` to `school_erp` for RLS tests)
# Option B: Docker Compose
docker compose -f docker/docker-compose.yml up -d

# Push Prisma schema, apply partial-index & RLS SQL migrations, and bootstrap seed data
pnpm db:push
for f in apps/api/prisma/migrations/000*/migration.sql; do
  sudo -u postgres psql -d school_erp -v ON_ERROR_STOP=1 -f "$f"
done
sudo -u postgres psql -d school_erp -c "GRANT school_erp_app TO school_erp;" 2>/dev/null || true
pnpm db:bootstrap

# Start API (http://localhost:4000) and Web (http://localhost:5173)
pnpm dev
```

### 3. Verify & Inspect

| Command / URL | Purpose |
|---|---|
| `pnpm typecheck` | Typecheck `contracts`, `api`, and `web` |
| `pnpm build` | Build shared contracts, API, and production Vite + Cloudflare Worker bundle |
| `pnpm test` | Run Vitest suites (API: 72 tests / 15 files incl. live RLS, billing/WhatsApp-only checkout, Phase 9 payroll/fees/alerts, WhatsApp/ECDSA licensing + signed deactivation & concurrent activation/transfer races, Phase 10 RBAC/scoping/dashboard-scoping/section-enrollment attendance checks/grace, journal reversal reconciliation, driver attendance read scoping, CMS sanitizer bypass/crash regression, concurrent payroll/refund/admission/reversal/token guards, MFA recovery-code preservation, cross-tenant SMS/message checks, exam grading/submit bounds, BullMQ retry status, SQL aggregations, Prisma error mapping, staff `userId` membership checks, and license overwrite protection; Web: 16 tests / 2 files; contracts ok) |
| `http://localhost:5173/` | Public Akai school website when signed out; Dashboard when signed in |
| `http://localhost:5173/public/demo-school` | Public school landing page & subpages (`/classes`, `/teachers`, `/admissions`, `/news`, `/pricing`, `/contact`, etc.) |
| `http://localhost:5173/login` | Sign In, Forgot/Reset Password & configurable 9-role Quick Sign In |
| `http://localhost:4000/docs` | Interactive OpenAPI 3.1 Swagger UI |
| `http://localhost:4000/healthz` | API liveness & active `APP_MODE` |

---

## 🗺 Roadmap

| Phase | Scope | Status |
|---|---|---|
| **Phase 0** | Monorepo, Docker, Prisma core, Argon2id + CSRF, `forTenant`, Storage, OpenAPI 3.1, Web Shell, CI | ✅ Done |
| **Phase 1** | Schools, RBAC UI, academic years, staff/teachers, students & guardians, CSV dry-run import | ✅ Done |
| **Phase 2** | Daily/period attendance, leave, conflict-free timetable, exams, homework, promotions/TCs | ✅ Done |
| **Phase 3A & 5A (MVP)** | Fee structures, invoices, payments, `pdfkit` receipts/report cards, `exceljs` export, maker-checker refunds, portals | ✅ Done |
| **Phase 3B & 4** | Double-entry accounting, library, transport, hostel, BullMQ async notifications | ✅ Done |
| **Phase 5B – 7** | Online exams, SSR dynamic school website, SaaS onboarding, PostgreSQL RLS, offline licence, full export | ✅ Done |
| **Phase 8** | SaaS plan quotas, subscription enforcement, billing schema (`0007`), dark mode, Cloudflare Workers web proxy (Razorpay runtime removed in favor of WhatsApp + ECDSA licensing) | ✅ Done |
| **Phase 9 & Licensing** | Staff payroll & payslip PDFs, staff attendance, admission conversion, bulk invoicing/reminders, Email/SMS adapters, public `/pricing`, WhatsApp checkout & ECDSA P-256 licensing, transport stop fees & portal enhancements | ✅ Done |
| **Phase 10 & Hardening** | Role permission seeding, `teacher`/`student`/`parent` record scoping (incl. `/dashboards/summary`), 7-day SaaS read-only grace period, platform plan/school PATCH CRUD, `/accept-invite` & direct user creation, staff editing, multi-driver routes (`0011`) with driver-scoped attendance reads & writes, public light/dark theme toggle, `forTenant` SQL write isolation, concurrent payment row locking, accounting journal creation/reversal reconciliation, API rate limiting, XSS/HTML-entity & CSV injection hardening, and Razorpay removal | ✅ Done |

---

## 📄 License

Distributed under the **MIT License**. See [LICENSE](LICENSE) for full terms.

---

<div align="center">

**Build by Abdurrahman**

</div>
