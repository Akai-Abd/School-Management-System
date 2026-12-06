-- WhatsApp subscription checkout & ECDSA P-256 license tracking
ALTER TABLE school_subscriptions ADD COLUMN IF NOT EXISTS active_license_key TEXT;

CREATE TABLE IF NOT EXISTS subscription_licenses (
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
);

CREATE INDEX IF NOT EXISTS subscription_licenses_school_created_idx ON subscription_licenses (school_id, created_at);
CREATE INDEX IF NOT EXISTS subscription_licenses_installation_idx ON subscription_licenses (installation_id);
CREATE INDEX IF NOT EXISTS subscription_licenses_status_created_idx ON subscription_licenses (status, created_at);
