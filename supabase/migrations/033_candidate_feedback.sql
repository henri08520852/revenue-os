-- ============================================================
-- 033: Heiße Firmen learn from decisions
--   Every Verwerfen / Nur als Company / Als Lead übernehmen is stored with the candidate's
--   features (legal form, industry, size, HR roles, brand …). lib/discovery/learn.ts turns them
--   into points that move similar open candidates up or down (hiring.learned).
-- ============================================================
create table if not exists candidate_feedback (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  candidate_id uuid unique references candidate_companies(id) on delete set null,
  name text not null,
  decision text not null check (decision in ('rejected', 'company', 'lead')),
  features text[] not null default '{}',
  score_at int,
  decided_by text,
  created_at timestamptz not null default now()
);
create index if not exists idx_candidate_feedback_project on candidate_feedback (project_id);
alter table candidate_feedback enable row level security;
drop policy if exists candidate_feedback_member_all on candidate_feedback;
create policy candidate_feedback_member_all on candidate_feedback for all using (is_project_member(project_id)) with check (is_project_member(project_id));

-- New learned points + score for many candidates in one call (service role only)
create or replace function apply_candidate_learning(p_ids uuid[], p_scores int[], p_learned jsonb[])
returns int language sql security invoker set search_path = public as $$
  with u as (select * from unnest(p_ids, p_scores, p_learned) as t(id, score, learned)),
  done as (
    update candidate_companies c
       set score = u.score, confidence = u.score,
           hiring = case when u.learned is null or u.learned = 'null'::jsonb then coalesce(c.hiring, '{}'::jsonb) - 'learned' else coalesce(c.hiring, '{}'::jsonb) || jsonb_build_object('learned', u.learned) end
      from u where c.id = u.id
    returning 1)
  select count(*)::int from done;
$$;
revoke all on function apply_candidate_learning(uuid[], int[], jsonb[]) from public, anon, authenticated;
grant execute on function apply_candidate_learning(uuid[], int[], jsonb[]) to service_role;
