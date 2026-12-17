-- 0021: admins can see who has access and add people up to admin level.
-- Safe to run more than once.
--
-- Before: owner_all (role_rank() >= 4) was the only policy on public.admins, so only owners
-- could read or change the list. Now:
--   * admins (rank 3) can read the list
--   * admins can add someone as member, creator or admin (never owner), and the row must
--     name the signed-in admin as added_by, so who added whom can't be forged
--   * removing people and changing levels stay owner only (owner_all, unchanged)
-- The existing triggers (t_admins_keep_owner, t_admins_no_truncate) still apply.

drop policy if exists admin_read on public.admins;
create policy admin_read on public.admins
  for select to authenticated
  using (role_rank() >= 3);

drop policy if exists admin_add_up_to_admin on public.admins;
create policy admin_add_up_to_admin on public.admins
  for insert to authenticated
  with check (
    role_rank() >= 3
    and role in ('member', 'creator', 'admin')
    and added_by = current_github_username()
  );
