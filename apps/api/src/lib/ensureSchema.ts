import { env } from '../config/env.js';
import { logger } from './logger.js';
import { prisma } from './prisma.js';

const ADDITIVE_STATEMENTS = [
  // Phase 8 — Razorpay billing columns & webhook table
  `ALTER TABLE subscription_plans ADD COLUMN IF NOT EXISTS razorpay_plan_id TEXT`,
  `ALTER TABLE school_subscriptions ADD COLUMN IF NOT EXISTS razorpay_subscription_id TEXT`,
  `CREATE UNIQUE INDEX IF NOT EXISTS school_subscriptions_razorpay_subscription_id_key
    ON school_subscriptions (razorpay_subscription_id)
    WHERE razorpay_subscription_id IS NOT NULL`,
  `CREATE TABLE IF NOT EXISTS billing_webhook_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    provider_event_id TEXT NOT NULL UNIQUE,
    event_type TEXT NOT NULL,
    school_id UUID,
    processed_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE INDEX IF NOT EXISTS billing_webhook_events_school_id_idx ON billing_webhook_events (school_id)`,
  // Phase 9 — Staff Payroll tables
  `CREATE TABLE IF NOT EXISTS staff_salary_structures (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES schools(id) ON DELETE RESTRICT,
    staff_id UUID NOT NULL UNIQUE,
    basic_pay NUMERIC(12, 2) NOT NULL,
    allowances NUMERIC(12, 2) NOT NULL DEFAULT 0,
    deductions NUMERIC(12, 2) NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT staff_salary_structures_school_staff_key UNIQUE (school_id, staff_id),
    CONSTRAINT staff_salary_structures_staff_fk FOREIGN KEY (staff_id, school_id) REFERENCES staff(id, school_id) ON DELETE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS staff_salary_structures_school_id_idx ON staff_salary_structures (school_id)`,
  `CREATE TABLE IF NOT EXISTS payroll_runs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES schools(id) ON DELETE RESTRICT,
    month TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft',
    total_gross NUMERIC(12, 2) NOT NULL DEFAULT 0,
    total_deductions NUMERIC(12, 2) NOT NULL DEFAULT 0,
    total_net NUMERIC(12, 2) NOT NULL DEFAULT 0,
    journal_entry_id UUID,
    created_by_user_id UUID NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT payroll_runs_id_school_key UNIQUE (id, school_id),
    CONSTRAINT payroll_runs_school_month_key UNIQUE (school_id, month)
  )`,
  `CREATE INDEX IF NOT EXISTS payroll_runs_school_created_idx ON payroll_runs (school_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS payslips (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES schools(id) ON DELETE RESTRICT,
    payroll_run_id UUID NOT NULL,
    staff_id UUID NOT NULL,
    basic_pay NUMERIC(12, 2) NOT NULL,
    allowances NUMERIC(12, 2) NOT NULL DEFAULT 0,
    deductions NUMERIC(12, 2) NOT NULL DEFAULT 0,
    net_pay NUMERIC(12, 2) NOT NULL,
    present_days INT NOT NULL DEFAULT 0,
    absent_days INT NOT NULL DEFAULT 0,
    paid_at TIMESTAMPTZ,
    CONSTRAINT payslips_run_staff_key UNIQUE (payroll_run_id, staff_id),
    CONSTRAINT payslips_run_fk FOREIGN KEY (payroll_run_id, school_id) REFERENCES payroll_runs(id, school_id) ON DELETE CASCADE,
    CONSTRAINT payslips_staff_fk FOREIGN KEY (staff_id, school_id) REFERENCES staff(id, school_id) ON DELETE RESTRICT
  )`,
  `CREATE INDEX IF NOT EXISTS payslips_school_staff_idx ON payslips (school_id, staff_id)`,
  // Phase 10 — WhatsApp subscription checkout & ECDSA license tracking
  `ALTER TABLE school_subscriptions ADD COLUMN IF NOT EXISTS active_license_key TEXT`,
  `CREATE TABLE IF NOT EXISTS subscription_licenses (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID REFERENCES schools(id) ON DELETE SET NULL,
    plan_id UUID REFERENCES subscription_plans(id) ON DELETE SET NULL,
    request_code TEXT NOT NULL UNIQUE,
    installation_id TEXT NOT NULL,
    plan_code TEXT NOT NULL,
    duration_days INT NOT NULL,
    amount_inr NUMERIC(10, 2) NOT NULL DEFAULT 0,
    contact_phone TEXT,
    client_details TEXT,
    order_type TEXT NOT NULL DEFAULT 'issue',
    status TEXT NOT NULL DEFAULT 'pending',
    license_key_hash TEXT UNIQUE,
    issued_license_key TEXT,
    expires_at TIMESTAMPTZ,
    issued_at TIMESTAMPTZ,
    activated_at TIMESTAMPTZ,
    revoked_at TIMESTAMPTZ,
    issued_by_user_id UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE INDEX IF NOT EXISTS subscription_licenses_school_created_idx ON subscription_licenses (school_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS subscription_licenses_installation_idx ON subscription_licenses (installation_id)`,
  `CREATE INDEX IF NOT EXISTS subscription_licenses_status_created_idx ON subscription_licenses (status, created_at)`,
  // Phase 10b — Transport stop fee
  `ALTER TABLE route_stops ADD COLUMN IF NOT EXISTS monthly_fee NUMERIC(10, 2) NOT NULL DEFAULT 0`,
  // Phase 11 — Multi-driver assignment per route + staff user index
  `CREATE TABLE IF NOT EXISTS transport_route_drivers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES schools(id) ON DELETE RESTRICT,
    route_id UUID NOT NULL,
    staff_id UUID NOT NULL,
    is_primary BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT transport_route_drivers_school_route_staff_key UNIQUE (school_id, route_id, staff_id),
    CONSTRAINT transport_route_drivers_route_fk FOREIGN KEY (route_id, school_id) REFERENCES transport_routes(id, school_id) ON DELETE CASCADE,
    CONSTRAINT transport_route_drivers_staff_fk FOREIGN KEY (staff_id, school_id) REFERENCES staff(id, school_id) ON DELETE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS transport_route_drivers_school_staff_idx ON transport_route_drivers (school_id, staff_id)`,
  `CREATE INDEX IF NOT EXISTS staff_school_user_idx ON staff (school_id, user_id)`,
  `ALTER TABLE transport_route_drivers ENABLE ROW LEVEL SECURITY`,
  `ALTER TABLE transport_route_drivers FORCE ROW LEVEL SECURITY`,
  `DROP POLICY IF EXISTS tenant_isolation_policy ON transport_route_drivers`,
  `CREATE POLICY tenant_isolation_policy ON transport_route_drivers USING (
    COALESCE(current_setting('app.current_school_id', true), '') = ''
    OR school_id::text = current_setting('app.current_school_id', true)
  ) WITH CHECK (
    COALESCE(current_setting('app.current_school_id', true), '') = ''
    OR school_id::text = current_setting('app.current_school_id', true)
  )`,
];

/** Ensures additive billing, payroll, and licensing schema exists on container boot. */
export async function ensureAdditiveSchema(): Promise<void> {
  try {
    for (const sql of ADDITIVE_STATEMENTS) {
      await prisma.$executeRawUnsafe(sql);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (env.NODE_ENV === 'production') {
      logger.error({ err: message }, 'Additive schema migration failed on production startup');
      throw err;
    }
    logger.warn({ err: message }, 'Additive schema check failed on startup');
  }
}
