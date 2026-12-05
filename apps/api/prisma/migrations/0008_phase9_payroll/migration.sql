-- Phase 9 Staff Payroll tables + RLS policies
CREATE TABLE IF NOT EXISTS staff_salary_structures (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE RESTRICT,
  staff_id UUID NOT NULL UNIQUE,
  basic_pay NUMERIC(12, 2) NOT NULL,
  allowances NUMERIC(12, 2) NOT NULL DEFAULT 0,
  deductions NUMERIC(12, 2) NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT staff_salary_structures_school_staff_key UNIQUE (school_id, staff_id),
  CONSTRAINT staff_salary_structures_staff_fk FOREIGN KEY (staff_id, school_id) REFERENCES staff(id, school_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS staff_salary_structures_school_id_idx ON staff_salary_structures (school_id);

CREATE TABLE IF NOT EXISTS payroll_runs (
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
);
CREATE INDEX IF NOT EXISTS payroll_runs_school_created_idx ON payroll_runs (school_id, created_at);

CREATE TABLE IF NOT EXISTS payslips (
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
);
CREATE INDEX IF NOT EXISTS payslips_school_staff_idx ON payslips (school_id, staff_id);

DO $$
DECLARE
  tbl text;
  payroll_tables text[] := ARRAY['staff_salary_structures', 'payroll_runs', 'payslips'];
BEGIN
  FOREACH tbl IN ARRAY payroll_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation_policy ON %I', tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation_policy ON %I USING (
        COALESCE(current_setting(''app.current_school_id'', true), '''') = ''''
        OR school_id::text = current_setting(''app.current_school_id'', true)
      ) WITH CHECK (
        COALESCE(current_setting(''app.current_school_id'', true), '''') = ''''
        OR school_id::text = current_setting(''app.current_school_id'', true)
      )',
      tbl
    );
  END LOOP;
END $$;
