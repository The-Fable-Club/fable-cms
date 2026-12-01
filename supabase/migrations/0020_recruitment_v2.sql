-- 0020: recruitment v2 (2nd/3rd preferences, tools, optional profile links, other clubs).
-- Additive; safe to run more than once.
--
-- What changes:
--   * 1st preference (`team`) must be an actual department (never 'Not sure yet')
--   * 2nd preference (`team_2`) is required and distinct from 1st (may be 'Not sure yet')
--   * 3rd preference (`team_3`) is optional and distinct from 1st & 2nd (may be 'Not sure yet')
--   * `tools`, `team_2_tools`, `team_3_tools` capture tools used for each chosen department
--   * `team_2_answer`, `team_3_answer` store `{q, a}` for the 2nd/3rd preference department question
--   * optional links: `resume_url`, `github_url`, `linkedin_url`, `portfolio_url`
--   * `other_club` (boolean) + required details (`other_club_name`, `other_club_role`,
--     `other_club_work`, `other_club_learnings`) when `other_club = true`
--
-- Take a backup (`npm run backup`) and clean up test rows before applying to production.

alter table public.applications add column if not exists team_2               text;
alter table public.applications add column if not exists team_3               text;
alter table public.applications add column if not exists tools                text;
alter table public.applications add column if not exists team_2_tools         text;
alter table public.applications add column if not exists team_3_tools         text;
alter table public.applications add column if not exists team_2_answer        jsonb;
alter table public.applications add column if not exists team_3_answer        jsonb;
alter table public.applications add column if not exists resume_url           text;
alter table public.applications add column if not exists github_url           text;
alter table public.applications add column if not exists linkedin_url         text;
alter table public.applications add column if not exists portfolio_url        text;
alter table public.applications add column if not exists other_club           boolean;
alter table public.applications add column if not exists other_club_name      text;
alter table public.applications add column if not exists other_club_role      text;
alter table public.applications add column if not exists other_club_work      text;
alter table public.applications add column if not exists other_club_learnings text;

-- Move any pre-v2 incomplete rows aside as 'pre-launch' (like 0008 did) so adding the new
-- completeness constraint cannot fail if old test rows are still present.
update public.applications
   set intake = 'pre-launch'
 where intake <> 'pre-launch'
   and (team_2 is null or tools is null or team_2_tools is null or team_2_answer is null or other_club is null);

alter table public.applications drop constraint if exists applications_team_2_check;
alter table public.applications add constraint applications_team_2_check
  check (team_2 is null or char_length(btrim(team_2)) between 2 and 60);

alter table public.applications drop constraint if exists applications_team_3_check;
alter table public.applications add constraint applications_team_3_check
  check (team_3 is null or char_length(btrim(team_3)) between 2 and 60);

alter table public.applications drop constraint if exists applications_teams_distinct_check;
alter table public.applications add constraint applications_teams_distinct_check check (
  (team_2 is null or team is null or team_2 <> team)
  and (team_3 is null or (team_2 is not null and (team is null or team_3 <> team) and team_3 <> team_2))
);

alter table public.applications drop constraint if exists applications_tools_check;
alter table public.applications add constraint applications_tools_check
  check (tools is null or char_length(btrim(tools)) between 2 and 600);

alter table public.applications drop constraint if exists applications_team_2_tools_check;
alter table public.applications add constraint applications_team_2_tools_check
  check (team_2_tools is null or char_length(btrim(team_2_tools)) between 2 and 600);

alter table public.applications drop constraint if exists applications_team_3_tools_check;
alter table public.applications add constraint applications_team_3_tools_check
  check (team_3_tools is null or char_length(btrim(team_3_tools)) between 2 and 600);

alter table public.applications drop constraint if exists applications_team_2_answer_check;
alter table public.applications add constraint applications_team_2_answer_check check (
  team_2_answer is null or (
    jsonb_typeof(team_2_answer) = 'object'
    and jsonb_typeof(team_2_answer -> 'q') = 'string'
    and jsonb_typeof(team_2_answer -> 'a') = 'string'
    and char_length(btrim(team_2_answer ->> 'q')) between 5 and 600
    and char_length(btrim(team_2_answer ->> 'a')) between 15 and 1200
    and octet_length(team_2_answer::text) <= 6000
  )
);

alter table public.applications drop constraint if exists applications_team_3_answer_check;
alter table public.applications add constraint applications_team_3_answer_check check (
  team_3_answer is null or (
    jsonb_typeof(team_3_answer) = 'object'
    and jsonb_typeof(team_3_answer -> 'q') = 'string'
    and jsonb_typeof(team_3_answer -> 'a') = 'string'
    and char_length(btrim(team_3_answer ->> 'q')) between 5 and 600
    and char_length(btrim(team_3_answer ->> 'a')) between 15 and 1200
    and octet_length(team_3_answer::text) <= 6000
  )
);

alter table public.applications drop constraint if exists applications_team_3_pair_check;
alter table public.applications add constraint applications_team_3_pair_check check (
  (team_3 is null and team_3_tools is null and team_3_answer is null)
  or (team_3 is not null and team_2 is not null and team_3_tools is not null and team_3_answer is not null)
);

alter table public.applications drop constraint if exists applications_resume_url_check;
alter table public.applications add constraint applications_resume_url_check
  check (resume_url is null or (char_length(btrim(resume_url)) between 8 and 500 and btrim(resume_url) ~* '^https?://[^\s]+$'));

alter table public.applications drop constraint if exists applications_github_url_check;
alter table public.applications add constraint applications_github_url_check
  check (github_url is null or (char_length(btrim(github_url)) between 8 and 500 and btrim(github_url) ~* '^https?://[^\s]+$'));

alter table public.applications drop constraint if exists applications_linkedin_url_check;
alter table public.applications add constraint applications_linkedin_url_check
  check (linkedin_url is null or (char_length(btrim(linkedin_url)) between 8 and 500 and btrim(linkedin_url) ~* '^https?://[^\s]+$'));

alter table public.applications drop constraint if exists applications_portfolio_url_check;
alter table public.applications add constraint applications_portfolio_url_check
  check (portfolio_url is null or (char_length(btrim(portfolio_url)) between 8 and 500 and btrim(portfolio_url) ~* '^https?://[^\s]+$'));

alter table public.applications drop constraint if exists applications_other_club_name_check;
alter table public.applications add constraint applications_other_club_name_check
  check (other_club_name is null or char_length(btrim(other_club_name)) between 2 and 150);

alter table public.applications drop constraint if exists applications_other_club_role_check;
alter table public.applications add constraint applications_other_club_role_check
  check (other_club_role is null or char_length(btrim(other_club_role)) between 2 and 120);

alter table public.applications drop constraint if exists applications_other_club_work_check;
alter table public.applications add constraint applications_other_club_work_check
  check (other_club_work is null or char_length(btrim(other_club_work)) between 10 and 1500);

alter table public.applications drop constraint if exists applications_other_club_learnings_check;
alter table public.applications add constraint applications_other_club_learnings_check
  check (other_club_learnings is null or char_length(btrim(other_club_learnings)) between 10 and 1500);

alter table public.applications drop constraint if exists applications_other_club_pair_check;
alter table public.applications add constraint applications_other_club_pair_check check (
  other_club is null
  or (
    other_club = false
    and other_club_name is null
    and other_club_role is null
    and other_club_work is null
    and other_club_learnings is null
  )
  or (
    other_club = true
    and other_club_name is not null
    and other_club_role is not null
    and other_club_work is not null
    and other_club_learnings is not null
  )
);

alter table public.applications drop constraint if exists applications_complete_check;
alter table public.applications add constraint applications_complete_check check (
  intake = 'pre-launch'
  or (
    phone is not null
    and team is not null
    and team <> 'Not sure yet'
    and team_2 is not null
    and tools is not null
    and team_2_tools is not null
    and team_2_answer is not null
    and other_club is not null
    and task is not null
    and (build is not null or answers is not null)
  )
);
