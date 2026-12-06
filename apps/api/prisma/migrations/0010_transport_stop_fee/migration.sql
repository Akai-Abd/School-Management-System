-- Transport stop-wise monthly fee
ALTER TABLE route_stops ADD COLUMN IF NOT EXISTS monthly_fee NUMERIC(10, 2) NOT NULL DEFAULT 0;
