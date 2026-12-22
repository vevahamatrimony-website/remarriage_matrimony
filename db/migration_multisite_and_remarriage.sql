-- =================================================================
-- MULTI-SITE & REMARRIAGE MIGRATION SQL
-- Run in Supabase Dashboard -> SQL Editor -> New Query -> Run
-- Safe to re-run (uses IF NOT EXISTS / CREATE OR REPLACE)
-- =================================================================

-- 1. Add site_key column for strict multi-website data separation
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS site_key text DEFAULT 'vevaha';

CREATE INDEX IF NOT EXISTS idx_profiles_site_key ON public.profiles(site_key);

ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS site_key text DEFAULT 'vevaha';

CREATE INDEX IF NOT EXISTS idx_payments_site_key ON public.payments(site_key);

-- Optional tables (guarded in case they exist)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'offline_members') THEN
    ALTER TABLE public.offline_members ADD COLUMN IF NOT EXISTS site_key text DEFAULT 'vevaha';
    CREATE INDEX IF NOT EXISTS idx_offline_members_site_key ON public.offline_members(site_key);
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'enquiries') THEN
    ALTER TABLE public.enquiries ADD COLUMN IF NOT EXISTS site_key text DEFAULT 'vevaha';
    CREATE INDEX IF NOT EXISTS idx_enquiries_site_key ON public.enquiries(site_key);
  END IF;
END $$;

-- 2. Add Remarriage Matrimony divorce tracking & restriction columns
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS divorce_case_number text,
  ADD COLUMN IF NOT EXISTS divorce_court_name text,
  ADD COLUMN IF NOT EXISTS divorce_case_status text,
  ADD COLUMN IF NOT EXISTS divorce_decree_number text,
  ADD COLUMN IF NOT EXISTS divorce_date date,
  ADD COLUMN IF NOT EXISTS divorce_ongoing_restricted boolean DEFAULT false,
  ADD COLUMN IF NOT EXISTS remarriage_verified_finalized boolean DEFAULT false;

-- Backfill existing profiles to site_key = 'vevaha' where NULL
UPDATE public.profiles SET site_key = 'vevaha' WHERE site_key IS NULL;

-- Backfill ongoing divorce restriction for existing awaiting-divorce / ongoing cases on remarriage
UPDATE public.profiles
SET divorce_ongoing_restricted = true
WHERE site_key = 'remarriage'
  AND lower(coalesce(marital_status, '')) IN ('divorce-case-ongoing', 'divorce case ongoing', 'awaiting-divorce', 'awaiting divorce')
  AND coalesce(remarriage_verified_finalized, false) = false;

-- 3. Site-aware unique member_id generator (VM / VK / RM)
CREATE OR REPLACE FUNCTION public.generate_member_id(p_prefix text DEFAULT 'VM')
RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  candidate text;
  tries int := 0;
  clean_prefix text;
BEGIN
  clean_prefix := upper(coalesce(nullif(trim(p_prefix), ''), 'VM'));
  LOOP
    candidate := clean_prefix ||
                 (floor(random() * 9 + 1)::int)::text ||
                 (floor(random() * 9 + 1)::int)::text ||
                 (floor(random() * 9 + 1)::int)::text ||
                 (floor(random() * 9 + 1)::int)::text ||
                 (floor(random() * 9 + 1)::int)::text ||
                 (floor(random() * 9 + 1)::int)::text ||
                 (floor(random() * 9 + 1)::int)::text ||
                 (floor(random() * 9 + 1)::int)::text;
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.profiles WHERE member_id = candidate);
    tries := tries + 1;
    IF tries > 30 THEN RAISE EXCEPTION 'Cannot generate unique member_id'; END IF;
  END LOOP;
  RETURN candidate;
END;
$$;

-- Confirm migration columns
SELECT column_name, data_type
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'profiles'
  AND column_name IN (
    'site_key', 'divorce_case_number', 'divorce_court_name',
    'divorce_case_status', 'divorce_decree_number', 'divorce_date',
    'divorce_ongoing_restricted', 'remarriage_verified_finalized'
  )
ORDER BY column_name;
