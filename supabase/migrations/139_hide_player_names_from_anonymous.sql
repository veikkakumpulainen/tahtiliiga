-- get_league_team_rosters() was executable by anyone, logged in or not, so
-- every league's player names were readable from the public internet (the
-- landing page index.web.tsx listed them to every visitor). Names are now
-- for logged-in users only. Visitors get get_league_public_teams() instead:
-- the team names and how many players there are, but nobody's name.

revoke all on function public.get_league_team_rosters(uuid) from public, anon;
grant execute on function public.get_league_team_rosters(uuid) to authenticated;

-- One row per team: the same teams, order and counting as
-- get_league_team_rosters() (every membership, pending ones too), with the
-- league's distinct player count repeated on each row for the landing page's
-- "Pelaajia liigassa (N)".
create or replace function public.get_league_public_teams(target_league_id uuid)
returns table (team_id uuid, team_name text, category text, player_count integer, league_player_count integer)
language sql
stable
security definer
set search_path = public
as $$
  select team.id, team.name, team.category,
    (select count(*)::integer from public.team_members membership where membership.team_id = team.id),
    (select count(distinct membership.user_id)::integer
      from public.team_members membership
      join public.teams league_team on league_team.id = membership.team_id
      where league_team.league_id = target_league_id)
  from public.teams team
  where team.league_id = target_league_id
  order by team.created_at desc;
$$;

revoke all on function public.get_league_public_teams(uuid) from public;
grant execute on function public.get_league_public_teams(uuid) to anon, authenticated;
