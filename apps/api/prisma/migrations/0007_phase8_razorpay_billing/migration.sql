-- Phase 8 Razorpay Billing fields & idempotent webhook log
ALTER TABLE subscription_plans ADD COLUMN IF NOT EXISTS razorpay_plan_id TEXT;
ALTER TABLE school_subscriptions ADD COLUMN IF NOT EXISTS razorpay_subscription_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS school_subscriptions_razorpay_subscription_id_key
  ON school_subscriptions (razorpay_subscription_id)
  WHERE razorpay_subscription_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS billing_webhook_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_event_id TEXT NOT NULL UNIQUE,
  event_type TEXT NOT NULL,
  school_id UUID,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS billing_webhook_events_school_id_idx ON billing_webhook_events (school_id);
