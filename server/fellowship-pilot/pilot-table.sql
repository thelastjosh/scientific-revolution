-- Fellowship "contribute to apply" pilot: one row per submitted contribution.
--
-- NOT a drizzle migration and NOT run automatically. Run it by hand against the
-- production database only once the pilot is approved to take real applications,
-- then set FELLOWSHIP_PILOT_STORE=postgres for production.
--
-- Locked down the same way as migration 0012: RLS on, no policies, and no access
-- for Supabase's anon / authenticated roles. The server's postgres role is unaffected.

create table if not exists public.fellowship_contributions (
  id            varchar(64) primary key,
  cohort_key    varchar(64) not null,
  name          text not null,
  email         text not null,
  issue_area_id varchar(64) not null,
  task_id       varchar(64) not null,
  presence      varchar(32) not null,
  contribution  text not null,
  link          text,
  process       text,
  word_count    integer not null default 0,
  elapsed_ms    bigint,
  ip_hash       varchar(64),
  status        varchar(24) not null default 'new',
  reviewer_note text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint fellowship_contributions_email_task unique (email, task_id)
);

alter table public.fellowship_contributions enable row level security;
alter table public.fellowship_contributions force row level security;
revoke all on public.fellowship_contributions from anon, authenticated;
