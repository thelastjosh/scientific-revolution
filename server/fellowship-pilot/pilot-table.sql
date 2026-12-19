-- Fellowship application pilot: one row per application.
--
-- The server creates this table on first use when FELLOWSHIP_PILOT_STORE=postgres
-- (see TABLE_SQL in store.ts, which must match this file). It is kept here so the
-- schema is easy to read and to run by hand.
--
-- Locked down like migration 0012: RLS on, no policies, and no access for
-- Supabase's anon / authenticated roles. The server's postgres role is unaffected.

create table if not exists public.fellowship_applications (
  id             varchar(64) primary key,
  cohort_key     varchar(64) not null,
  name           text not null,
  email          text not null,
  issue_area_id  varchar(64) not null,
  presence       varchar(32) not null,
  reflection     text not null,
  hopes          text not null default '',
  link           text,
  word_count     integer not null default 0,
  primer_score   integer not null default 0,
  primer_total   integer not null default 0,
  events_opt_in  boolean not null default false,
  elapsed_ms     bigint,
  ip_hash        varchar(64),
  status         varchar(24) not null default 'new',
  reviewer_note  text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint fellowship_applications_cohort_email unique (cohort_key, email)
);
alter table public.fellowship_applications add column if not exists hopes text not null default '';
alter table public.fellowship_applications enable row level security;
alter table public.fellowship_applications force row level security;
revoke all on public.fellowship_applications from anon, authenticated;
