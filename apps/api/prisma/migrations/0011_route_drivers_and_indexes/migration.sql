-- Multi-driver assignment per transport route + staff user_id index
CREATE TABLE IF NOT EXISTS transport_route_drivers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE RESTRICT,
  route_id UUID NOT NULL,
  staff_id UUID NOT NULL,
  is_primary BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT transport_route_drivers_school_route_staff_key UNIQUE (school_id, route_id, staff_id),
  CONSTRAINT transport_route_drivers_route_fk FOREIGN KEY (route_id, school_id) REFERENCES transport_routes(id, school_id) ON DELETE CASCADE,
  CONSTRAINT transport_route_drivers_staff_fk FOREIGN KEY (staff_id, school_id) REFERENCES staff(id, school_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS transport_route_drivers_school_staff_idx ON transport_route_drivers (school_id, staff_id);
CREATE INDEX IF NOT EXISTS staff_school_user_idx ON staff (school_id, user_id);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'school_erp_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE transport_route_drivers TO school_erp_app;
  END IF;
END $$;

ALTER TABLE transport_route_drivers ENABLE ROW LEVEL SECURITY;
ALTER TABLE transport_route_drivers FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON transport_route_drivers;
CREATE POLICY tenant_isolation_policy ON transport_route_drivers USING (
  COALESCE(current_setting('app.current_school_id', true), '') = ''
  OR school_id::text = current_setting('app.current_school_id', true)
) WITH CHECK (
  COALESCE(current_setting('app.current_school_id', true), '') = ''
  OR school_id::text = current_setting('app.current_school_id', true)
);
