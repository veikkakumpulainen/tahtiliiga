import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, Redirect, useFocusEffect } from "expo-router";
import { ActivityIndicator, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import ScreenHeader from "../../components/ScreenHeader";
import TeamRosterList, { groupRosterByTeam, type TeamRosterRow } from "../../components/TeamRosterList";
import { useSelectedLeague } from "../../context/SelectedLeagueContext";
import { useWideLayout } from "../../hooks/useAppColumn";
import { useAuth } from "../../hooks/useAuth";
import { formatFinnishDate } from "../../lib/dates";
import { supabase } from "../../lib/supabase";
import { colors, shadow } from "../../theme";

type League = { id: string; name: string; status: string };
type Standing = { group_id: string; group_name: string; team_id: string; team_name: string; played: number; wins: number; losses: number; points: number; rank_position?: number };
const categories = [["avoin", "Avoin"], ["mixty", "Mixty"]] as const;
const viewOptions = [["groups", "Lohkot"], ["total", "Kokonaistilanne"]] as const;
const categoryLabel = (value: string) => categories.find(([key]) => key === value)?.[1] ?? value;
const viewLabel = (value: string) => viewOptions.find(([key]) => key === value)?.[1] ?? value;

type Movement = "promoted" | "relegated" | "qualifies" | null;

const groupNumberOf = (groupName: string | undefined) => {
  const match = groupName?.match(/^Lohko ([0-9]+)$/);
  return match ? Number(match[1]) : null;
};

// Mirrors complete_league_round / start_qualification_round: a lower group's
// winner swaps with the upper group's last team, and the upper group's third
// plays a qualification match against the lower group's second.
function movementOf(rank: number, lastRank: number, groupNumber: number | null, topGroupNumber: number | null, bottomGroupNumber: number | null): Movement {
  if (groupNumber === null) return null;
  const hasUpperGroup = groupNumber !== topGroupNumber;
  const hasLowerGroup = groupNumber !== bottomGroupNumber;
  if (rank === 1 && hasUpperGroup) return "promoted";
  if (rank === lastRank && hasLowerGroup) return "relegated";
  if ((rank === 3 && hasLowerGroup) || (rank === 2 && hasUpperGroup)) return "qualifies";
  return null;
}

function movementMarker(movement: Movement) {
  if (movement === "promoted") return <Text style={styles.promoted}> ▲</Text>;
  if (movement === "relegated") return <Text style={styles.relegated}> ▼</Text>;
  if (movement === "qualifies") return <Text style={styles.qualifies}> ⇅</Text>;
  return null;
}

// On the wide dashboard (home.tsx) the standings are a column of Koti.
export default function LeaguesScreen() {
  const wide = useWideLayout();
  if (wide) return <Redirect href="/(tabs)/home" />;
  return <LeaguesContent />;
}

// `embedded`: shown as a dashboard column, under the page's own header.
export function LeaguesContent({ embedded = false }: { embedded?: boolean }) {
  const { session } = useAuth();
  const { selectedLeague, loading: leaguesContextLoading } = useSelectedLeague();
  const [league, setLeague] = useState<League | null>(null);
  const [category, setCategory] = useState<string>("avoin");
  const [loadingLeague, setLoadingLeague] = useState(true);
  const [rosterRows, setRosterRows] = useState<(TeamRosterRow & { category: string })[]>([]);
  const [loadingRoster, setLoadingRoster] = useState(false);
  const [standings, setStandings] = useState<Standing[]>([]);
  const [standingsView, setStandingsView] = useState<"groups" | "total">("groups");
  const [loadingStandings, setLoadingStandings] = useState(false);
  const [error, setError] = useState("");
  const [ownGroupId, setOwnGroupId] = useState<string | null>(null);
  const [ownTeamId, setOwnTeamId] = useState<string | null>(null);
  const [qualificationRoundActive, setQualificationRoundActive] = useState(false);
  const [nextRoundStartDate, setNextRoundStartDate] = useState<string | null>(null);
  // Set during a regular round that has a next round; `qualifies` when that
  // next round is a qualification round (only then do 2nd/3rd play one).
  const [projection, setProjection] = useState<{ qualifies: boolean } | null>(null);
  const scrollRef = useRef<ScrollView>(null);
  const [pendingScrollGroupId, setPendingScrollGroupId] = useState<string | null>(null);

  const loadOpenLeague = useCallback(async (client: NonNullable<typeof supabase>) => {
    const today = new Date().toISOString().slice(0, 10);
    const { data: openRows } = await client.from("leagues").select("id, name, status, start_date, registration_deadline").in("status", ["registration_open", "upcoming"]).order("start_date", { ascending: true });
    const rows = (openRows ?? []) as { id: string; name: string; status: string; registration_deadline: string | null }[];
    const openRow = rows.filter((row) => row.status === "registration_open").find((row) => !row.registration_deadline || row.registration_deadline >= today) ?? rows.find((row) => row.status === "upcoming") ?? null;
    setLeague(openRow ? { id: openRow.id, name: openRow.name, status: openRow.status } : null);
    setCategory("avoin");
  }, []);

  const loadLeague = useCallback(async () => {
    if (!supabase) { setLoadingLeague(false); return; }
    if (leaguesContextLoading) return;
    setLoadingLeague(true);
    const client = supabase;
    if (!selectedLeague) {
      // No leagues exist anywhere yet (or nobody's logged in) - fall back to
      // the registration_open/upcoming browse prompt.
      await loadOpenLeague(client);
      setLoadingLeague(false);
      return;
    }
    setLeague(selectedLeague);
    if (session?.user.id) {
      const { data: membershipData } = await client.from("team_members").select("teams(league_id, category)").eq("user_id", session.user.id).eq("status", "active");
      const memberships = (membershipData ?? []) as unknown as { teams: { league_id: string; category: string } | { league_id: string; category: string }[] | null }[];
      const teamRows = memberships.flatMap((membership) => Array.isArray(membership.teams) ? membership.teams : membership.teams ? [membership.teams] : []);
      const categoriesForSelected = [...new Set(teamRows.filter((team) => team.league_id === selectedLeague.id).map((team) => team.category))];
      setCategory(categoriesForSelected.length === 1 ? categoriesForSelected[0] : "avoin");
    } else {
      setCategory("avoin");
    }
    setLoadingLeague(false);
  }, [session?.user.id, loadOpenLeague, selectedLeague, leaguesContextLoading]);

  useFocusEffect(useCallback(() => { void loadLeague(); }, [loadLeague]));

  const loadRoster = useCallback(async () => {
    if (!supabase || !league) { setRosterRows([]); return; }
    // Ongoing leagues only use the roster for the tap-to-show-players rows
    // in the standings, so a failure there shouldn't replace the standings
    // with an error card.
    const ongoing = league.status === "ongoing";
    if (!ongoing) { setLoadingRoster(true); setError(""); }
    const { data, error: rosterError } = await supabase.rpc("get_league_team_rosters", { target_league_id: league.id });
    if (!ongoing) setLoadingRoster(false);
    if (rosterError) { if (!ongoing) setError(`Joukkueiden lataus epäonnistui: ${rosterError.message}`); setRosterRows([]); return; }
    setRosterRows((data ?? []) as (TeamRosterRow & { category: string })[]);
  }, [league]);

  useEffect(() => { void loadRoster(); }, [loadRoster]);

  const loadStandings = useCallback(async () => {
    if (!supabase || !league || league.status !== "ongoing") { setStandings([]); return; }
    setLoadingStandings(true);
    setError("");
    const functionName = standingsView === "total" ? "get_league_total_standings" : "get_league_standings_with_tiebreakers";
    const { data, error: standingsError } = await supabase.rpc(functionName, { target_league_id: league.id, target_category: category });
    if (standingsError) {
      setError(`Tulostaulukon lataus epäonnistui: ${standingsError.message}`);
      setStandings([]);
    } else {
      setStandings(((data ?? []) as Standing[]).map((row) => ({
        group_id: row.group_id,
        group_name: row.group_name,
        team_id: row.team_id,
        team_name: row.team_name,
        played: Number(row.played),
        wins: Number(row.wins),
        losses: Number(row.losses),
        points: Number(row.points),
        rank_position: row.rank_position === undefined ? undefined : Number(row.rank_position),
      })));
    }
    setLoadingStandings(false);
  }, [league, category, standingsView]);

  const loadRoundState = useCallback(async () => {
    if (!supabase || !league || league.status !== "ongoing") { setQualificationRoundActive(false); setNextRoundStartDate(null); setProjection(null); return; }
    const client = supabase;
    const leagueId = league.id;
    const { data: activeRound } = await client.from("league_rounds").select("id, end_date, round_type").eq("league_id", leagueId).eq("status", "active").maybeSingle();
    const { data: nextRound } = activeRound
      ? await client.from("league_rounds").select("start_date, round_type").eq("league_id", leagueId).eq("status", "draft").gte("start_date", activeRound.end_date).order("start_date", { ascending: true }).limit(1).maybeSingle()
      : { data: null };
    const qualification = activeRound?.round_type === "qualification";
    setQualificationRoundActive(qualification);
    setNextRoundStartDate(qualification ? nextRound?.start_date ?? null : null);
    // A regular round with a round after it: show where the teams would move
    // if it ended now. The last round of the league moves nobody that matters.
    setProjection(activeRound?.round_type === "regular" && nextRound ? { qualifies: nextRound.round_type === "qualification" } : null);
  }, [league]);

  // Rounds change while the app stays open (admin completes one, starts the
  // next), so refetch standings and the round state every time the tab is
  // opened - not only when the selected league changes.
  useFocusEffect(useCallback(() => { void loadStandings(); void loadRoundState(); }, [loadStandings, loadRoundState]));

  // Own-group lookup for the "scroll to my lohko" behavior below - resolved
  // separately from loadStandings since it depends on the user's team, not
  // the standings rows (which don't carry membership info).
  useEffect(() => {
    if (!supabase || !session?.user.id || !league) { setOwnGroupId(null); setOwnTeamId(null); return; }
    const client = supabase;
    const leagueId = league.id;
    void client.from("team_members").select("teams(id, league_id, category)").eq("user_id", session.user.id).eq("status", "active").then(({ data }) => {
      const memberships = (data ?? []) as unknown as { teams: { id: string; league_id: string; category: string } | { id: string; league_id: string; category: string }[] | null }[];
      const teamRows = memberships.flatMap((membership) => Array.isArray(membership.teams) ? membership.teams : membership.teams ? [membership.teams] : []);
      const ownTeam = teamRows.find((team) => team.league_id === leagueId && team.category === category);
      setOwnTeamId(ownTeam?.id ?? null);
      if (!ownTeam) { setOwnGroupId(null); return; }
      void client.from("group_teams").select("group_id").eq("team_id", ownTeam.id).maybeSingle().then(({ data: groupRow }) => setOwnGroupId(groupRow?.group_id ?? null));
    });
  }, [session?.user.id, league, category]);

  const groupIds = [...new Set(standings.map((standing) => standing.group_id))].sort((a, b) => (standings.find((standing) => standing.group_id === a)?.group_name ?? "").localeCompare(standings.find((standing) => standing.group_id === b)?.group_name ?? "", "fi", { numeric: true }));

  // Scrolling to the own group is an *intent* (bump the counter) separate
  // from the data it needs (ownGroupId, measured offsets) being ready yet.
  // Tapping the bottom "Liiga" tab only re-fires focus - it doesn't wait for
  // anything - so the actual scroll has to happen in a effect that reacts
  // whenever either the intent or the data changes, in whichever order they
  // arrive, rather than being attempted once at the moment of the tap.
  const [wantsOwnGroupScroll, setWantsOwnGroupScroll] = useState(0);
  const requestOwnGroupScroll = useCallback(() => setWantsOwnGroupScroll((current) => current + 1), []);

  useFocusEffect(useCallback(() => { if (standingsView === "groups") requestOwnGroupScroll(); }, [standingsView, requestOwnGroupScroll]));

  // A cached offset from an earlier visit would be scrollable to immediately,
  // but re-measuring is what's actually reliable: the group section below is
  // keyed on ownGroupLayoutPass, bumped together with every scroll request,
  // which forces React to remount it and fire a fresh onLayout - that's when
  // the scroll happens. Bumping it here rather than on the focus intent alone
  // matters on the first visit after sign-in: the groups can render before
  // ownGroupId arrives, and without a remount no onLayout would fire again.
  const [ownGroupLayoutPass, setOwnGroupLayoutPass] = useState(0);
  useEffect(() => {
    if (!wantsOwnGroupScroll || standingsView !== "groups" || !ownGroupId) return;
    setPendingScrollGroupId(ownGroupId);
    setOwnGroupLayoutPass((current) => current + 1);
  }, [wantsOwnGroupScroll, standingsView, ownGroupId, groupIds.join(",")]);
  // Divisions that actually have teams in this league; with only one, the
  // division switch is hidden and that division is shown.
  const leagueCategories = useMemo(() => [...new Set(rosterRows.map((row) => row.category))], [rosterRows]);
  useEffect(() => { if (leagueCategories.length === 1 && category !== leagueCategories[0]) setCategory(leagueCategories[0]); }, [leagueCategories, category]);
  const [viewPickerVisible, setViewPickerVisible] = useState(false);
  const ongoing = league?.status === "ongoing";
  const visibleCategories = leagueCategories.length > 0 ? categories.filter(([value]) => leagueCategories.includes(value)) : [...categories];
  const selectView = (nextCategory: string, nextView: typeof standingsView) => {
    setViewPickerVisible(false);
    setCategory(nextCategory);
    setStandingsView(nextView);
    if (nextView === "groups") requestOwnGroupScroll(); else scrollRef.current?.scrollTo({ y: 0, animated: true });
  };
  const categoryTeams = groupRosterByTeam(rosterRows.filter((row) => row.category === category));
  const groupNumbers = standings.map((standing) => groupNumberOf(standing.group_name)).filter((value): value is number => value !== null);
  const topGroupNumber = groupNumbers.length ? Math.min(...groupNumbers) : null;
  const bottomGroupNumber = groupNumbers.length ? Math.max(...groupNumbers) : null;

  // Tapping a standings row toggles that team's player names below it.
  const [expandedRowKey, setExpandedRowKey] = useState<string | null>(null);
  const playersByTeam = new Map(groupRosterByTeam(rosterRows.filter((row) => row.status === "active")).map((team) => [team.id, team.players]));
  const renderStandingRow = (rowKey: string, row: Standing, rank: number, marker: ReactNode) => {
    const isOwn = row.team_id === ownTeamId;
    const players = playersByTeam.get(row.team_id) ?? [];
    const expanded = expandedRowKey === rowKey;
    return <Pressable key={rowKey} onPress={() => setExpandedRowKey(expanded ? null : rowKey)} style={[styles.rowWrap, isOwn && styles.ownRow]}>
      <View style={styles.row}>
        <Text style={[styles.cell, styles.rank]}>{rank}</Text><Text style={[styles.cell, styles.team, isOwn && styles.ownTeamText]}>{row.team_name}{marker}</Text><Text style={styles.cell}>{row.played}</Text><Text style={styles.cell}>{row.wins}</Text><Text style={styles.cell}>{row.losses}</Text><Text style={[styles.cell, styles.points]}>{row.points}</Text>
      </View>
      {expanded ? <Text style={styles.playerNames}>{players.length ? players.map((player) => `${player.first_name} ${player.last_name}${player.is_captain ? " (C)" : ""}`).join(", ") : "Pelaajatietoja ei saatavilla."}</Text> : null}
    </Pressable>;
  };

  return (
    <View style={[styles.page, Platform.OS === "web" && styles.pageWeb]}>
      {embedded ? null : <ScreenHeader />}
      {loadingLeague ? <ActivityIndicator color={colors.green} style={styles.loading} /> : !league ? <View style={styles.body}>
        <View style={styles.empty}>
          <Text style={styles.emptyTitle}>{session ? "Et ole vielä ilmoittautunut liigaan." : "Ei avoinna olevaa liigaa juuri nyt."}</Text>
          <Text style={styles.emptyText}>Avoinna olevat liigat löytyvät Koti-välilehdeltä.</Text>
          <Link href="/(tabs)/home" asChild><Pressable style={styles.homeButton}><Text style={styles.homeButtonText}>Koti-välilehdelle</Text></Pressable></Link>
        </View>
      </View> : <>
        <View style={styles.fixedHeader}>
          {!session || selectedLeague?.id === league.id ? null : <Text style={styles.leagueName}>{league.name}</Text>}
          {/* One button for both choices (division + view); opens a list of all combinations. */}
          {visibleCategories.length * (ongoing ? viewOptions.length : 1) > 1 ? <Pressable onPress={() => setViewPickerVisible(true)} style={[styles.viewPickerButton, (!session || selectedLeague?.id === league.id) && styles.viewPickerButtonNoLeagueName]} accessibilityRole="button" accessibilityLabel="Vaihda näkymää">
            <Text style={styles.viewPickerButtonText}>{[visibleCategories.length > 1 ? categoryLabel(category) : null, ongoing ? viewLabel(standingsView) : null].filter(Boolean).join(" · ")}</Text>
            <Text style={styles.viewPickerChevron}>▾</Text>
          </Pressable> : null}
        </View>
        <Modal visible={viewPickerVisible} transparent animationType="fade" onRequestClose={() => setViewPickerVisible(false)}>
          <Pressable style={styles.viewPickerBackdrop} onPress={() => setViewPickerVisible(false)}>
            <Pressable style={styles.viewPickerCard} onPress={(event) => event.stopPropagation()}>
              <Text style={styles.viewPickerTitle}>Valitse näkymä</Text>
              {visibleCategories.map(([categoryValue, categoryText]) => <View key={categoryValue} style={styles.viewPickerGroup}>
                {ongoing ? <>
                  {visibleCategories.length > 1 ? <Text style={styles.viewPickerGroupLabel}>{categoryText.toUpperCase()}</Text> : null}
                  {viewOptions.map(([viewValue, viewText]) => {
                    const isSelected = category === categoryValue && standingsView === viewValue;
                    return <Pressable key={viewValue} onPress={() => selectView(categoryValue, viewValue)} style={[styles.viewPickerOption, isSelected && styles.viewPickerOptionSelected]}>
                      <Text style={[styles.viewPickerOptionText, isSelected && styles.viewPickerOptionTextSelected]}>{viewText}</Text>
                    </Pressable>;
                  })}
                </> : <Pressable onPress={() => selectView(categoryValue, standingsView)} style={[styles.viewPickerOption, category === categoryValue && styles.viewPickerOptionSelected]}>
                  <Text style={[styles.viewPickerOptionText, category === categoryValue && styles.viewPickerOptionTextSelected]}>{categoryText}</Text>
                </Pressable>}
              </View>)}
            </Pressable>
          </Pressable>
        </Modal>
        <ScrollView ref={scrollRef} style={styles.scroll} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.scrollBody}>
          {league.status !== "ongoing" ? (<>
            <Text style={styles.registeredTitle}>Ilmoittautuneet joukkueet</Text>
            {loadingRoster ? <ActivityIndicator color={colors.green} style={styles.loading} /> : error ? <View style={[styles.empty, styles.registeredEmpty]}>
              <Text style={styles.emptyTitle}>Joukkueita ei voitu ladata.</Text>
              <Text style={styles.emptyText}>{error}</Text>
            </View> : categoryTeams.length === 0 ? <View style={[styles.empty, styles.registeredEmpty]}>
              <Text style={styles.emptyTitle}>Ei vielä ilmoittautuneita joukkueita.</Text>
            </View> : <TeamRosterList teams={categoryTeams} ownTeamId={ownTeamId} />}
          </>) : loadingStandings ? <ActivityIndicator color={colors.green} style={styles.loading} /> : error ? <View style={styles.empty}>
            <Text style={styles.emptyTitle}>Tuloksia ei voitu ladata.</Text>
            <Text style={styles.emptyText}>{error}</Text>
          </View> : (standingsView === "groups" ? groupIds.length === 0 : standings.length === 0) ? <View style={styles.empty}>
            <Text style={styles.emptyTitle}>Tulostaulukoita ei ole vielä saatavilla.</Text>
            <Text style={styles.emptyText}>Lohkojen joukkueet ja ottelut näkyvät tässä, kun järjestäjä on julkaissut ne.</Text>
          </View> : standingsView === "total" ? <View style={styles.groupSection}>
            <View style={styles.table}>
              <View style={styles.header}>
                <Text style={[styles.headCell, styles.rank]}>SIJA</Text><Text style={[styles.headCell, styles.team]}>JOUKKUE</Text><Text style={styles.headCell}>O</Text><Text style={styles.headCell}>V</Text><Text style={styles.headCell}>H</Text><Text style={styles.headCell}>P</Text>
              </View>
              {[...standings].sort((left, right) => right.points - left.points || right.wins - left.wins || left.team_name.localeCompare(right.team_name)).map((row, index) => renderStandingRow(`total-${row.team_id}-${index}`, row, index + 1, null))}
            </View>
          </View> : <>{qualificationRoundActive ? <View style={styles.empty}>
            <Text style={styles.emptyTitle}>Karsintakierros käynnissä.</Text>
            <Text style={styles.emptyText}>Alla edellisen kierroksen lopputilanne. Uudet lohkot julkaistaan{nextRoundStartDate ? ` ${formatFinnishDate(nextRoundStartDate)}` : ""} kun karsintakierros päättyy.</Text>
            <View style={styles.legend}>
              <Text style={styles.legendItem}><Text style={styles.promoted}>▲</Text> Nousee ylempään lohkoon</Text>
              <Text style={styles.legendItem}><Text style={styles.relegated}>▼</Text> Putoaa alempaan lohkoon</Text>
              <Text style={styles.legendItem}><Text style={styles.qualifies}>⇅</Text> Pelaa karsintaottelun</Text>
            </View>
          </View> : projection && standings.some((standing) => standing.played > 0) ? <View style={styles.projectionLegend}>
            <Text style={styles.legendTitle}>Jos kierros päättyisi nyt</Text>
            <View style={[styles.legend, styles.legendCompact]}>
              <Text style={styles.legendItem}><Text style={styles.promoted}>▲</Text> Nousemassa ylempään lohkoon</Text>
              <Text style={styles.legendItem}><Text style={styles.relegated}>▼</Text> Putoamassa alempaan lohkoon</Text>
              {projection.qualifies ? <Text style={styles.legendItem}><Text style={styles.qualifies}>⇅</Text> Pelaamassa karsintaottelua</Text> : null}
            </View>
          </View> : null}{groupIds.map((groupId, groupIndex) => {
            const groupStandings = standings.filter((standing) => standing.group_id === groupId).sort((left, right) => (left.rank_position ?? Number.MAX_SAFE_INTEGER) - (right.rank_position ?? Number.MAX_SAFE_INTEGER));
            const groupNumber = groupNumberOf(groupStandings[0]?.group_name);
            const lastRank = Math.max(...groupStandings.map((row, index) => row.rank_position ?? index + 1));
            // During a regular round, a group's order means nothing until it
            // has played; qualification spots only exist if one follows.
            const showProjection = Boolean(projection) && groupStandings.some((row) => row.played > 0);
            const markerFor = (rank: number) => {
              if (!qualificationRoundActive && !showProjection) return null;
              const movement = movementOf(rank, lastRank, groupNumber, topGroupNumber, bottomGroupNumber);
              return movementMarker(movement === "qualifies" && !qualificationRoundActive && !projection?.qualifies ? null : movement);
            };
            return <View key={`group-${groupId}-${groupIndex}-${ownGroupLayoutPass}`} style={styles.groupSection} onLayout={(event) => {
              if (pendingScrollGroupId === groupId) {
                scrollRef.current?.scrollTo({ y: Math.max(0, event.nativeEvent.layout.y - 12), animated: true });
                setPendingScrollGroupId(null);
              }
            }}>
              <Text style={styles.groupName}>{groupStandings[0]?.group_name}</Text>
              <View style={styles.table}>
                <View style={styles.header}>
                  <Text style={[styles.headCell, styles.rank]}>SIJA</Text><Text style={[styles.headCell, styles.team]}>JOUKKUE</Text><Text style={styles.headCell}>O</Text><Text style={styles.headCell}>V</Text><Text style={styles.headCell}>H</Text><Text style={styles.headCell}>P</Text>
                </View>
                {groupStandings.map((row, index) => renderStandingRow(`group-${groupId}-team-${row.team_id}-${index}`, row, row.rank_position ?? index + 1, markerFor(row.rank_position ?? index + 1)))}
              </View>
            </View>;
          })}</>}
        </View>
        </ScrollView>
      </>}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.canvas },
  pageWeb: { paddingBottom: 3 },
  scroll: { flex: 1 },
  content: { paddingBottom: 32 },
  body: { padding: 22, paddingTop: 27 },
  fixedHeader: { paddingHorizontal: 22, paddingTop: 27, paddingBottom: 4, backgroundColor: colors.canvas },
  scrollBody: { paddingHorizontal: 22, paddingTop: 16 },
  leagueName: { color: colors.ink, fontSize: 26, fontWeight: "800" },
  viewPickerButton: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 18, borderWidth: 1, borderColor: colors.line, borderRadius: 10, paddingVertical: 11, paddingHorizontal: 14, backgroundColor: colors.surface },
  viewPickerButtonNoLeagueName: { marginTop: 0 },
  viewPickerButtonText: { color: colors.ink, fontSize: 14, fontWeight: "800" },
  viewPickerChevron: { color: colors.muted, fontSize: 14, fontWeight: "800" },
  viewPickerBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.45)", justifyContent: "center", padding: 24 },
  viewPickerCard: { backgroundColor: colors.surface, borderRadius: 16, padding: 18, width: "100%", maxWidth: 420, alignSelf: "center" },
  viewPickerTitle: { color: colors.ink, fontSize: 16, fontWeight: "900", marginBottom: 6 },
  viewPickerGroup: { marginTop: 10 },
  viewPickerGroupLabel: { color: colors.muted, fontSize: 11, fontWeight: "900", letterSpacing: 0.5, marginBottom: 6 },
  viewPickerOption: { paddingVertical: 12, paddingHorizontal: 14, borderRadius: 10, borderWidth: 1, borderColor: colors.line, marginBottom: 6 },
  viewPickerOptionSelected: { backgroundColor: colors.green, borderColor: colors.green },
  viewPickerOptionText: { color: colors.ink, fontSize: 14, fontWeight: "800" },
  viewPickerOptionTextSelected: { color: colors.surface },
  loading: { marginTop: 30 },
  groupSection: { marginTop: 20 },
  groupName: { color: colors.green, fontSize: 15, fontWeight: "900", marginBottom: 8 },
  registeredTitle: { color: colors.green, fontSize: 15, fontWeight: "900" },
  table: { backgroundColor: colors.surface, borderRadius: 18, overflow: "hidden", ...shadow },
  header: { backgroundColor: colors.green, flexDirection: "row", paddingVertical: 14, paddingHorizontal: 10 },
  rowWrap: { borderBottomWidth: 1, borderBottomColor: colors.line },
  row: { flexDirection: "row", paddingVertical: 17, paddingHorizontal: 10, alignItems: "center" },
  playerNames: { color: colors.muted, fontSize: 12, lineHeight: 18, paddingHorizontal: 16, paddingBottom: 14, marginTop: -6 },
  ownRow: { backgroundColor: "rgba(211,175,55,0.14)", borderLeftWidth: 3, borderLeftColor: colors.green },
  ownTeamText: { color: colors.greenBright, fontWeight: "900" },
  headCell: { color: colors.lime, fontSize: 10, fontWeight: "900", textAlign: "center", flex: 1 },
  cell: { color: colors.ink, fontSize: 12, fontWeight: "700", textAlign: "center", flex: 1 },
  rank: { flex: 0.6 },
  team: { flex: 2.3, textAlign: "left" },
  points: { color: colors.greenBright, fontWeight: "900" },
  empty: { backgroundColor: colors.mint, borderRadius: 18, padding: 20, ...shadow },
  registeredEmpty: { marginTop: 12 },
  legend: { marginTop: 12, gap: 4 },
  projectionLegend: { marginTop: 4 },
  legendCompact: { marginTop: 6 },
  legendTitle: { color: colors.green, fontSize: 12, fontWeight: "900" },
  legendItem: { color: colors.muted, fontSize: 12, fontWeight: "700" },
  promoted: { color: "#4CAF50", fontWeight: "900" },
  relegated: { color: colors.coral, fontWeight: "900" },
  qualifies: { color: colors.green, fontWeight: "900" },
  emptyTitle: { color: colors.green, fontWeight: "700", fontSize: 13, lineHeight: 19 },
  emptyText: { color: colors.muted, fontSize: 13, lineHeight: 19, marginTop: 7 },
  homeButton: { backgroundColor: colors.green, borderRadius: 13, padding: 15, marginTop: 16, alignItems: "center" },
  homeButtonText: { color: colors.surface, fontWeight: "800" },
});
