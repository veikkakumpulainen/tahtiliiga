import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, AppState, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import * as WebBrowser from "expo-web-browser";
import GroupMatches from "../../components/GroupMatches";
import LeagueInfoModal from "../../components/LeagueInfoModal";
import LeagueRoundSchedule from "../../components/LeagueRoundSchedule";
import ScreenHeader, { leagueStatusLabels } from "../../components/ScreenHeader";
import { useSelectedLeague } from "../../context/SelectedLeagueContext";
import { type ColumnFrame, DashboardColumnContext } from "../../context/DashboardColumnContext";
import { useWideLayout } from "../../hooks/useAppColumn";
import { useUnreadChat } from "../../hooks/useUnreadChat";
import { useAuth } from "../../hooks/useAuth";
import { ChatContent } from "./chat";
import { InfoContent } from "./info";
import { LeaguesContent } from "./leagues";
import { formatFinnishDate } from "../../lib/dates";
import { supabase } from "../../lib/supabase";
import { buildPaymentUrl, getOrCreatePaymentId, PARTICIPATION_FEE } from "../../lib/stripe";
import { colors } from "../../theme";

type Team = {
  id: string;
  leagueId: string;
  name: string;
  skill_level: string;
  category: string;
  leagueName: string;
  leagueStatus: string;
  leagueInfoText: string | null;
  startDate: string;
  endDate: string | null;
  groupId?: string;
  groupName?: string;
};

type RosterPlayer = { team_id: string; player_id: string; first_name: string; last_name: string; is_captain: boolean };

const categoryLabels: Record<string, string> = { avoin: "Avoin", mixty: "Mixty" };

type Invitation = { team_id: string; team_name: string; league_id: string; league_name: string; captain_name: string | null; league_start_date: string; league_end_date: string | null };
type OpenLeague = { id: string; name: string; start_date: string; end_date: string | null; registration_deadline: string | null; registration_opens_at: string | null; status: string; info_text: string | null; city_id: string; city_name: string };
type LeagueIntro = { name: string; text: string };

// Registration is open for real only until its deadline.
const today = () => new Date().toISOString().slice(0, 10);
const isRegistrable = (league: OpenLeague) => league.status === "registration_open" && (!league.registration_deadline || league.registration_deadline >= today());

export default function HomeScreen() {
  const wide = useWideLayout();
  return wide ? <WideDashboard /> : <HomeContent />;
}

// Wide browser windows: every tab on one page under one header - Koti,
// Liiga, and a last column whose title row switches between Chat and Muu.
// Each column scrolls on its own.
function WideDashboard() {
  const [lastTab, setLastTab] = useState<"chat" | "info">("chat");
  const hasUnreadChat = useUnreadChat();
  // A link into a chat thread (e.g. a match card's chat button) shows Chat.
  const { groupId, directId, adminChatId, qualificationMatchId, openAt } = useLocalSearchParams<{ groupId?: string; directId?: string; adminChatId?: string; qualificationMatchId?: string; openAt?: string }>();
  useEffect(() => {
    if (groupId || directId || adminChatId || qualificationMatchId) setLastTab("chat");
  }, [groupId, directId, adminChatId, qualificationMatchId, openAt]);

  const columns = [
    { key: "home", style: styles.homeColumn, title: "Omat ottelut", content: <HomeContent embedded /> },
    { key: "standings", style: styles.standingsColumn, title: "Sarjataulukot", content: <LeaguesContent embedded /> },
  ];
  const lastTabs = [["chat", "Chat"], ["info", "Muu"]] as const;

  // Where Omat ottelut sits in the window, for the match editor's modals
  // (see DashboardColumnContext). Re-measured whenever the column resizes.
  const homeColumnRef = useRef<View>(null);
  const [homeColumnFrame, setHomeColumnFrame] = useState<ColumnFrame | null>(null);
  const measureHomeColumn = useCallback(() => homeColumnRef.current?.measureInWindow((x, _y, width) => {
    setHomeColumnFrame((current) => current && current.left === x && current.width === width ? current : { left: x, width });
  }), []);
  // The centered page can move without the column's own layout changing.
  const { width: windowWidth } = useWindowDimensions();
  useEffect(() => { measureHomeColumn(); }, [windowWidth, measureHomeColumn]);

  return <View style={styles.page}>
    <ScreenHeader />
    <View style={styles.dashboard}>
      <DashboardColumnContext.Provider value={homeColumnFrame}>
        {columns.map((column, index) => <View key={column.key} ref={column.key === "home" ? homeColumnRef : undefined} onLayout={column.key === "home" ? measureHomeColumn : undefined} style={[styles.dashboardColumn, column.style, index > 0 && styles.dashboardColumnDivider]}>
          <Text style={styles.dashboardColumnTitle}>{column.title.toUpperCase()}</Text>
          <View style={styles.dashboardColumnBody}>{column.content}</View>
        </View>)}
      </DashboardColumnContext.Provider>
      <View style={[styles.dashboardColumn, styles.chatColumn, styles.dashboardColumnDivider]}>
        <View style={styles.dashboardTabRow}>
          {lastTabs.map(([key, label]) => <Pressable key={key} onPress={() => setLastTab(key)} accessibilityRole="tab" accessibilityState={{ selected: lastTab === key }} style={[styles.dashboardTab, lastTab === key && styles.dashboardTabSelected]}>
            <View style={styles.dashboardTabLabel}>
              <Text style={[styles.dashboardTabText, lastTab === key && styles.dashboardTabTextSelected]}>{label.toUpperCase()}</Text>
              {key === "chat" && hasUnreadChat ? <View style={styles.unreadDot} accessibilityLabel="Lukemattomia viestejä" /> : null}
            </View>
          </Pressable>)}
        </View>
        {/* Both stay mounted, so an open chat thread survives a look at Muu. */}
        <View style={[styles.dashboardColumnBody, lastTab !== "chat" && styles.hidden]}><ChatContent embedded /></View>
        <View style={[styles.dashboardColumnBody, lastTab !== "info" && styles.hidden]}><InfoContent embedded /></View>
      </View>
    </View>
  </View>;
}

// `embedded`: shown as a dashboard column, under the page's own header.
function HomeContent({ embedded = false }: { embedded?: boolean }) {
  const { session } = useAuth();
  const { selectedLeague, isMyLeague, myLeagues, hasExplicitSelection, loading: leaguesLoading, refresh: refreshMyLeagues } = useSelectedLeague();
  // Without an unfinished league of their own, and until they pick one, the
  // user browses every current league here; otherwise home shows one league.
  const inUnfinishedLeague = myLeagues.some((league) => league.status !== "finished");
  const browseAll = !leaguesLoading && !inUnfinishedLeague && !hasExplicitSelection;
  const { justRegistered } = useLocalSearchParams<{ justRegistered?: string }>();
  const [teams, setTeams] = useState<Team[]>([]);
  const [rosterRows, setRosterRows] = useState<RosterPlayer[]>([]);
  const [paymentStatuses, setPaymentStatuses] = useState<Record<string, string>>({});
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [respondingTeamId, setRespondingTeamId] = useState<string | null>(null);
  const [inviteError, setInviteError] = useState("");
  const [inviteSuccess, setInviteSuccess] = useState("");
  const [openLeague, setOpenLeague] = useState<OpenLeague | null>(null);
  const [ongoingLeague, setOngoingLeague] = useState<OpenLeague | null>(null);
  const [browseLeagues, setBrowseLeagues] = useState<OpenLeague[]>([]);
  // Set when the round schedule opens from a league in the browse list.
  const [scheduleLeagueId, setScheduleLeagueId] = useState<string | null>(null);
  const [payingTeamId, setPayingTeamId] = useState<string | null>(null);
  const [payError, setPayError] = useState("");
  const [selectedTeamCategory, setSelectedTeamCategory] = useState<string | null>(null);
  const [leaguePlayerCount, setLeaguePlayerCount] = useState<number | null>(null);
  const [leagueIntro, setLeagueIntro] = useState<LeagueIntro | null>(null);
  const [showRoundSchedule, setShowRoundSchedule] = useState(false);
  const [activeRoundName, setActiveRoundName] = useState<string | null>(null);

  const loadOpenLeague = useCallback(async () => {
    if (!supabase) return;
    const { data } = await supabase.from("leagues").select("id, name, start_date, end_date, registration_deadline, registration_opens_at, status, info_text, city_id, cities(name)").in("status", ["registration_open", "upcoming", "ongoing"]).order("start_date", { ascending: true });
    const rows = ((data ?? []) as unknown as (Omit<OpenLeague, "city_name"> & { cities: { name: string } | { name: string }[] | null })[]).map(({ cities, ...row }) => ({ ...row, city_name: (Array.isArray(cities) ? cities[0] : cities)?.name ?? "" }));
    setBrowseLeagues(rows);
    const selected = selectedLeague ? rows.find((row) => row.id === selectedLeague.id) : undefined;
    // While the selected league runs, the card also tells when the next one
    // in the same city opens for registration.
    const sameCity = rows.filter((row) => row.city_id === selectedLeague?.city_id && row.id !== selected?.id);
    const nextInCity = sameCity.find(isRegistrable) ?? sameCity.find((row) => row.status === "upcoming") ?? null;
    if (selected?.status === "ongoing") { setOngoingLeague(selected); setOpenLeague(nextInCity); return; }
    setOpenLeague(selected ?? null);
    setOngoingLeague(null);
  }, [selectedLeague]);

  useFocusEffect(useCallback(() => { void loadOpenLeague(); }, [loadOpenLeague]));

  const loadHome = useCallback(async () => {
    if (!supabase || !session?.user.id) return;
    const client = supabase;
    const [{ data: membershipData }, { data: invitationData }] = await Promise.all([
      client.from("team_members").select("team_id, teams(id, name, skill_level, category, league_id)").eq("user_id", session.user.id).eq("status", "active"),
      client.rpc("get_pending_team_invitations"),
    ]);
    setInvitations((invitationData ?? []) as Invitation[]);

    const memberships = (membershipData ?? []) as unknown as { teams?: { id: string; name: string; skill_level: string; category: string; league_id: string } | { id: string; name: string; skill_level: string; category: string; league_id: string }[] | null }[];
    const teamRows = memberships.flatMap((membership) => Array.isArray(membership.teams) ? membership.teams : membership.teams ? [membership.teams] : []);
    const leagueIds = [...new Set(teamRows.map((team) => team.league_id))];
    const teamIds = teamRows.map((team) => team.id);
    const [{ data: leagueRows }, { data: groupRows }, { data: paymentRows }, rosterResults] = await Promise.all([
      leagueIds.length ? client.from("leagues").select("id, name, start_date, end_date, status, info_text").in("id", leagueIds) : Promise.resolve({ data: [] }),
      teamIds.length ? client.from("group_teams").select("team_id, group_id, groups(id, name)").in("team_id", teamIds) : Promise.resolve({ data: [] }),
      teamIds.length ? client.from("payments").select("team_id, user_id, payment_status").in("team_id", teamIds) : Promise.resolve({ data: [] }),
      Promise.all(leagueIds.map((leagueId) => client.rpc("get_league_team_rosters", { target_league_id: leagueId }))),
    ]);
    setPaymentStatuses(Object.fromEntries((paymentRows ?? []).map((row: { team_id: string; user_id: string; payment_status: string }) => [`${row.team_id}:${row.user_id}`, row.payment_status])));
    setRosterRows(rosterResults.flatMap((result) => (result.data ?? []) as RosterPlayer[]).filter((row) => teamIds.includes(row.team_id)));

    const leagueMap = new Map((leagueRows ?? []).map((league) => [league.id, league]));
    const groupMap = new Map((groupRows ?? []).map((group) => [group.team_id, group]));
    const nextTeams = teamRows.map((team) => {
      const league = leagueMap.get(team.league_id);
      const group = groupMap.get(team.id);
      const groupRelation = group?.groups as { id: string; name: string } | { id: string; name: string }[] | null;
      const selectedGroup = Array.isArray(groupRelation) ? groupRelation[0] : groupRelation;
      return {
        id: team.id,
        leagueId: team.league_id,
        name: team.name,
        skill_level: team.skill_level,
        category: team.category,
        leagueName: league?.name ?? "",
        leagueStatus: league?.status ?? "",
        leagueInfoText: league?.info_text ?? null,
        startDate: league?.start_date ?? "",
        endDate: league?.end_date ?? null,
        groupId: group?.group_id,
        groupName: selectedGroup?.name,
      };
    }).sort((left, right) => Number(right.leagueStatus === "ongoing") - Number(left.leagueStatus === "ongoing"));

    setTeams(nextTeams);
    void refreshMyLeagues();
  }, [session?.user.id, refreshMyLeagues]);

  useFocusEffect(useCallback(() => { void loadHome(); }, [loadHome]));

  // On Android openBrowserAsync resolves as soon as the Custom Tab opens, so
  // the reload in payOwnFee runs before payment. Returning from the browser
  // does not refocus the tab either, so reload when the app becomes active.
  useFocusEffect(useCallback(() => {
    const subscription = AppState.addEventListener("change", (state) => { if (state === "active") void loadHome(); });
    return () => subscription.remove();
  }, [loadHome]));

  const respondToInvitation = async (teamId: string, accept: boolean) => {
    if (!supabase) return;
    const invitation = invitations.find((item) => item.team_id === teamId);
    setRespondingTeamId(teamId);
    setInviteError("");
    const { error } = await supabase.rpc(accept ? "accept_team_invitation" : "decline_team_invitation", { target_team_id: teamId });
    setRespondingTeamId(null);
    if (error) { setInviteError(error.message.includes("Email not confirmed") ? "Vahvista sähköpostiosoitteesi ennen kutsun hyväksymistä." : "Kutsuun vastaaminen epäonnistui."); return; }
    if (accept && invitation) setInviteSuccess(`Olet nyt mukana liigassa ${invitation.league_name} joukkueessa ${invitation.team_name}.`);
    await loadHome();
  };

  const payOwnFee = async (team: Team) => {
    if (!supabase || !session?.user.id) return;
    setPayingTeamId(team.id);
    setPayError("");
    const paymentId = await getOrCreatePaymentId(supabase, team.id, session.user.id);
    setPayingTeamId(null);
    if (!paymentId) { setPayError("Maksun aloitus epäonnistui. Yritä uudelleen."); return; }
    const url = buildPaymentUrl(paymentId);
    if (!url) { setPayError("Maksulinkkiä ei ole vielä määritetty."); return; }
    await WebBrowser.openBrowserAsync(url);
    await loadHome();
  };

  const teamIdsKey = teams.map((team) => team.id).join(",");

  useEffect(() => {
    if (!supabase || !teamIdsKey) return;
    const client = supabase;
    const teamIds = new Set(teamIdsKey.split(","));
    // No `filter` here on purpose: postgres_changes filter strings only support
    // simple comparisons (eq/lt/gt/...), not an `in.(...)` list - a filter built
    // from a joined id list here would silently never match. RLS already limits
    // delivery to payments this user may see, so filter the small remainder
    // client-side instead.
    // Unique topic per effect run: see useUnreadChat.ts for why a fixed
    // topic name can make client.channel() dedupe onto an already-subscribed
    // channel and throw when .on() is called on it.
    const channel = client.channel(`own-payment-status:${session?.user.id}:${Date.now()}:${Math.random()}`);
    channel.on("postgres_changes", { event: "UPDATE", schema: "public", table: "payments" }, (payload) => {
      const row = payload.new as { team_id: string; user_id: string; payment_status: string };
      if (!teamIds.has(row.team_id)) return;
      setPaymentStatuses((current) => ({ ...current, [`${row.team_id}:${row.user_id}`]: row.payment_status }));
      if (row.payment_status === "paid" && row.user_id === session?.user.id) setInviteSuccess("Osallistumismaksu maksettu onnistuneesti! Kiitos.");
    });
    channel.subscribe();
    return () => { void client.removeChannel(channel); };
  }, [teamIdsKey, session?.user.id]);

  useEffect(() => {
    if (justRegistered === "session") setInviteSuccess("Tili luotu onnistuneesti! Muista vahvistaa sähköpostiosoitteesi, jotta voit ilmoittautua liigoihin. Tarkista sähköpostisi (myös roskapostikansio).");
    else if (justRegistered === "pending") setInviteSuccess("Tili luotiin! Tarkista sähköpostisi ja vahvista tilisi ennen kirjautumista.");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const leagueId = isMyLeague ? selectedLeague?.id : openLeague?.id;
    if (!supabase || !leagueId) { setLeaguePlayerCount(null); return; }
    const client = supabase;
    let cancelled = false;
    void client.rpc("get_league_team_rosters", { target_league_id: leagueId }).then(({ data }) => {
      if (cancelled) return;
      const rows = (data ?? []) as { player_id: string }[];
      setLeaguePlayerCount(new Set(rows.map((row) => row.player_id)).size);
    });
    return () => { cancelled = true; };
  }, [isMyLeague, openLeague?.id, selectedLeague?.id]);

  useEffect(() => {
    const leagueId = selectedLeague?.id ?? teams[0]?.leagueId;
    if (!supabase || !leagueId) { setActiveRoundName(null); return; }
    const client = supabase;
    let cancelled = false;
    void client.from("league_rounds").select("name").eq("league_id", leagueId).eq("status", "active").order("start_date", { ascending: false }).limit(1).maybeSingle().then(({ data }) => {
      if (cancelled) return;
      setActiveRoundName(data?.name ?? null);
    });
    return () => { cancelled = true; };
  }, [selectedLeague?.id, teams]);

  const myCategoriesInOpenLeague = new Set(teams.filter((team) => team.leagueId === openLeague?.id).map((team) => team.category));
  const canRegisterOtherCategory = openLeague?.status === "registration_open" && myCategoriesInOpenLeague.size < 2 && myCategoriesInOpenLeague.size > 0;
  const missingCategory = myCategoriesInOpenLeague.has("avoin") ? "mixty" : myCategoriesInOpenLeague.has("mixty") ? "avoin" : undefined;
  const registerMissingLabel = missingCategory === "avoin" ? "Ilmoittaudu avoimeen" : missingCategory === "mixty" ? "Ilmoittaudu mixtyyn" : "Ilmoittaudu toiseen sarjaan";
  const targetLeagueId = selectedLeague?.id ?? teams[0]?.leagueId;
  // Without an own team in the selected league, the card shows either that
  // league or its city's current one (see loadOpenLeague).
  const showsOngoingLeague = Boolean(ongoingLeague);
  const activeLeagueId = isMyLeague ? targetLeagueId : showsOngoingLeague ? ongoingLeague?.id : openLeague?.id;
  // Closed or finished leagues aren't in loadOpenLeague's list, so a picked
  // one gets a short card of its own.
  const viewedClosedLeague = selectedLeague && !isMyLeague && (selectedLeague.status === "finished" || selectedLeague.status === "registration_closed") ? selectedLeague : null;
  const currentLeagueTeams = targetLeagueId ? teams.filter((team) => team.leagueId === targetLeagueId).sort((left, right) => Number(left.category === "mixty") - Number(right.category === "mixty")) : [];
  const primary = currentLeagueTeams[0];
  const showCategoryToggle = primary?.leagueStatus === "ongoing" && currentLeagueTeams.length > 1;
  const myTeamCategories = [...new Set(currentLeagueTeams.map((team) => team.category))];
  const categoryHeaderText = primary?.leagueStatus !== "ongoing"
    ? "Padel - Avoin ja Mixty"
    : `${activeRoundName ?? ""}${myTeamCategories.length === 1 ? `${activeRoundName ? " - " : ""}${categoryLabels[myTeamCategories[0]] ?? myTeamCategories[0]}` : ""}`;
  const showTeamCategoryLabel = !(primary?.leagueStatus === "ongoing" && myTeamCategories.length === 1);
  const visibleLeagueTeams = showCategoryToggle
    ? currentLeagueTeams.filter((team) => team.category === (selectedTeamCategory ?? primary.category))
    : currentLeagueTeams;

  return <View style={[styles.page, Platform.OS === "web" && styles.pageWeb]}>
    {embedded ? null : <ScreenHeader />}
    <Modal visible={Boolean(inviteSuccess)} transparent animationType="fade" onRequestClose={() => {}}>
      <View style={styles.inviteSuccessBackdrop}>
        <View style={styles.inviteSuccessBox}>
          <Pressable onPress={() => setInviteSuccess("")} accessibilityRole="button" accessibilityLabel="Sulje" style={styles.inviteSuccessClose}><Text style={styles.inviteSuccessCloseText}>×</Text></Pressable>
          <Text style={styles.inviteSuccessText}>{inviteSuccess}</Text>
          <Pressable onPress={() => setInviteSuccess("")} style={styles.inviteSuccessButton}><Text style={styles.inviteSuccessButtonText}>Selvä</Text></Pressable>
        </View>
      </View>
    </Modal>
    <LeagueInfoModal visible={leagueIntro !== null} title={leagueIntro?.name ?? ""} text={leagueIntro?.text ?? ""} onClose={() => setLeagueIntro(null)} />
    {scheduleLeagueId ?? activeLeagueId ? <LeagueRoundSchedule leagueId={(scheduleLeagueId ?? activeLeagueId)!} visible={showRoundSchedule} onClose={() => { setShowRoundSchedule(false); setScheduleLeagueId(null); }} /> : null}
    {showCategoryToggle ? <View style={styles.fixedHeader}>
      <View style={styles.categoryToggle}>
        {currentLeagueTeams.map((team) => <Pressable key={team.id} onPress={() => setSelectedTeamCategory(team.category)} style={[styles.categoryToggleButton, (selectedTeamCategory ?? primary.category) === team.category && styles.categoryToggleButtonSelected]}>
          <Text style={[styles.categoryToggleText, (selectedTeamCategory ?? primary.category) === team.category && styles.categoryToggleTextSelected]}>{categoryLabels[team.category] ?? team.category}</Text>
        </Pressable>)}
      </View>
    </View> : null}
    <ScrollView style={styles.scroll} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
    <View style={[styles.scrollBody, showCategoryToggle && styles.scrollBodyWithFixedHeader]}>
    {invitations.length > 0 ? <View style={styles.invites}>
      {invitations.map((invitation) => <View key={invitation.team_id}>
        <Text style={styles.inviteTitle}>Sinut on lisätty joukkueeseen {invitation.team_name}</Text>
        <Text style={styles.inviteCopy}>{invitation.league_name}{invitation.captain_name ? ` · Kapteeni ${invitation.captain_name}` : ""}</Text>
        <Text style={styles.inviteDates}>{formatFinnishDate(invitation.league_start_date)}{invitation.league_end_date ? ` - ${formatFinnishDate(invitation.league_end_date)}` : ""}</Text>
        <LeagueRoundSchedule leagueId={invitation.league_id} />
        {respondingTeamId === invitation.team_id ? <ActivityIndicator color={colors.green} style={styles.inviteLoading} /> : <View style={styles.inviteActions}>
          <Pressable style={styles.inviteAccept} onPress={() => void respondToInvitation(invitation.team_id, true)}><Text style={styles.inviteAcceptText}>Hyväksy</Text></Pressable>
          <Pressable style={styles.inviteDecline} onPress={() => void respondToInvitation(invitation.team_id, false)}><Text style={styles.inviteDeclineText}>Hylkää</Text></Pressable>
        </View>}
        {inviteError ? <Text style={styles.inviteError}>{inviteError}</Text> : null}
      </View>)}
    </View> : null}
    {browseAll ? <>
      <Text style={styles.browseTitle}>Liigat</Text>
      {browseLeagues.length === 0 ? <View style={styles.openLeagueCard}><Text style={styles.emptyCopy}>Uudet liigat ilmestyvät tähän, kun ilmoittautuminen avataan.</Text></View> : browseLeagues.map((league) => <View key={league.id} style={[styles.openLeagueCard, styles.browseCard]}>
        <Text style={styles.browseLeagueName}>{league.name}</Text>
        <Text style={styles.browseLeagueMeta}>{league.city_name ? `${league.city_name} · ` : ""}{leagueStatusLabels[league.status] ?? league.status}</Text>
        <View style={styles.categoryRow}>
          <Text style={styles.categoryText}>Padel - Avoin ja Mixty</Text>
          <View style={styles.infoButtonsInline}>
            {league.info_text?.trim() ? <Pressable onPress={() => setLeagueIntro({ name: league.name, text: league.info_text ?? "" })} style={styles.infoTextButton}><Text style={styles.infoTextButtonLabel}>Info</Text></Pressable> : null}
            <Pressable onPress={() => { setScheduleLeagueId(league.id); setShowRoundSchedule(true); }} style={styles.infoTextButton}><Text style={styles.infoTextButtonLabel}>Kierrosaikataulu</Text></Pressable>
          </View>
        </View>
        <View style={styles.dateRow}>
          <View><Text style={styles.cardLabel}>{league.status === "ongoing" ? "LIIGA ALKOI" : "LIIGA ALKAA"}</Text><Text style={styles.season}>{formatFinnishDate(league.start_date)}</Text></View>
          <View><Text style={styles.cardLabel}>LIIGA LOPPUU</Text><Text style={styles.season}>{formatFinnishDate(league.end_date)}</Text></View>
          {isRegistrable(league) && league.registration_deadline ? <View><Text style={styles.cardLabel}>ILMOITTAUTUMISEN DEADLINE</Text><Text style={styles.season}>{formatFinnishDate(league.registration_deadline)}</Text></View> : null}
        </View>
        {isRegistrable(league) ? <Pressable style={styles.browseButton} onPress={() => router.push(`/league/${league.id}/register` as never)}><Text style={styles.browseText}>Ilmoittaudu joukkueella</Text><Text style={styles.arrow}>→</Text></Pressable>
          : league.status === "upcoming" ? <Text style={styles.cardNote}>{league.registration_opens_at ? `Ilmoittautuminen aukeaa ${formatFinnishDate(league.registration_opens_at)}.` : "Ilmoittautuminen avautuu pian."}</Text> : null}
      </View>)}
    </> : !primary && !(teams.length === 0 && invitations.length > 0) ? <View style={styles.openLeagueCard}>
      {viewedClosedLeague ? <>
        <Text style={styles.categoryText}>Padel - Avoin ja Mixty</Text>
        <Text style={styles.cardNote}>{viewedClosedLeague.status === "finished" ? "Liiga on päättynyt." : "Liigan ilmoittautuminen on suljettu."}</Text>
      </> : ongoingLeague && showsOngoingLeague ? <>
        <View style={styles.categoryRow}>
          <Text style={styles.categoryText}>Padel - Avoin ja Mixty</Text>
          <View style={styles.infoButtonsInline}>
            {ongoingLeague.info_text?.trim() ? <Pressable onPress={() => setLeagueIntro({ name: ongoingLeague.name, text: ongoingLeague.info_text ?? "" })} style={styles.infoTextButton}><Text style={styles.infoTextButtonLabel}>Info</Text></Pressable> : null}
            <Pressable onPress={() => setShowRoundSchedule(true)} style={styles.infoTextButton}><Text style={styles.infoTextButtonLabel}>Kierrosaikataulu</Text></Pressable>
          </View>
        </View>
        <View style={styles.dateRow}>
          <View><Text style={styles.cardLabel}>LIIGA ALKOI</Text><Text style={styles.season}>{formatFinnishDate(ongoingLeague.start_date)}</Text></View>
          <View><Text style={styles.cardLabel}>LIIGA LOPPUU</Text><Text style={styles.season}>{formatFinnishDate(ongoingLeague.end_date)}</Text></View>
        </View>
        <Text style={styles.cardNote}>{openLeague && isRegistrable(openLeague) ? `Liiga on jo käynnissä. Seuraavan liigan (${openLeague.name}) ilmoittautuminen on auki.` : openLeague ? `Liiga on jo käynnissä. Seuraavan liigan ilmoittautuminen aukeaa ${openLeague.registration_opens_at ? formatFinnishDate(openLeague.registration_opens_at) : "pian"}.` : "Liiga on jo käynnissä. Seuraavan liigan ilmoittautuminen aukeaa tähän myöhemmin."}</Text>
      </> : openLeague ? <>
        <View style={styles.categoryRow}>
          <Text style={styles.categoryText}>Padel - Avoin ja Mixty</Text>
          <View style={styles.infoButtonsInline}>
            {openLeague.info_text?.trim() ? <Pressable onPress={() => setLeagueIntro({ name: openLeague.name, text: openLeague.info_text ?? "" })} style={styles.infoTextButton}><Text style={styles.infoTextButtonLabel}>Info</Text></Pressable> : null}
            <Pressable onPress={() => setShowRoundSchedule(true)} style={styles.infoTextButton}><Text style={styles.infoTextButtonLabel}>Kierrosaikataulu</Text></Pressable>
          </View>
        </View>
        {leaguePlayerCount !== null ? <Text style={styles.playerCountTextRow}>PELAAJIA LIIGASSA {leaguePlayerCount}</Text> : null}
        <View style={styles.dateRow}>
          <View><Text style={styles.cardLabel}>LIIGA ALKAA</Text><Text style={styles.season}>{formatFinnishDate(openLeague.start_date)}</Text></View>
          <View><Text style={styles.cardLabel}>LIIGA LOPPUU</Text><Text style={styles.season}>{formatFinnishDate(openLeague.end_date)}</Text></View>
          {openLeague.registration_deadline ? <View><Text style={styles.cardLabel}>ILMOITTAUTUMISEN DEADLINE</Text><Text style={styles.season}>{formatFinnishDate(openLeague.registration_deadline)}</Text></View> : null}
        </View>
        {openLeague.status === "registration_open" ? (
          <Pressable style={styles.browseButton} onPress={() => router.push(`/league/${openLeague.id}/register` as never)}><Text style={styles.browseText}>Ilmoittaudu joukkueella</Text><Text style={styles.arrow}>→</Text></Pressable>
        ) : <Text style={styles.cardNote}>{openLeague.registration_opens_at ? `Ilmoittautuminen aukeaa ${formatFinnishDate(openLeague.registration_opens_at)}.` : "Ilmoittautuminen avautuu pian."}</Text>}
      </> : <Text style={styles.emptyCopy}>Uudet liigat ilmestyvät tähän, kun ilmoittautuminen avataan.</Text>}
    </View> : !primary ? null : <View style={styles.leagueCard}>
      <View style={styles.categoryRow}>
        <Text style={styles.categoryText}>{categoryHeaderText}</Text>
        <View style={styles.infoButtonsInline}>
          {primary.leagueInfoText?.trim() ? <Pressable onPress={() => setLeagueIntro({ name: primary.leagueName, text: primary.leagueInfoText ?? "" })} style={styles.infoTextButton}><Text style={styles.infoTextButtonLabel}>Info</Text></Pressable> : null}
          <Pressable onPress={() => setShowRoundSchedule(true)} style={styles.infoTextButton}><Text style={styles.infoTextButtonLabel}>Kierrosaikataulu</Text></Pressable>
        </View>
      </View>
      {leaguePlayerCount !== null && primary.leagueStatus !== "ongoing" ? <Text style={styles.playerCountTextRow}>PELAAJIA LIIGASSA {leaguePlayerCount}</Text> : null}
      {primary.leagueStatus !== "ongoing" || (canRegisterOtherCategory && openLeague) ? <View style={styles.dateRow}>
        {primary.leagueStatus !== "ongoing" ? <>
          <View><Text style={styles.cardLabel}>LIIGA ALKAA</Text><Text style={styles.season}>{formatFinnishDate(primary.startDate)}</Text></View>
          <View><Text style={styles.cardLabel}>LIIGA LOPPUU</Text><Text style={styles.season}>{formatFinnishDate(primary.endDate)}</Text></View>
        </> : null}
        {canRegisterOtherCategory && openLeague ? <View><Text style={styles.cardLabel}>ILMOITTAUTUMISEN DEADLINE</Text><Text style={styles.season}>{formatFinnishDate(openLeague.registration_deadline)}</Text></View> : null}
      </View> : null}
      {visibleLeagueTeams.map((team) => { const teamPlayers = rosterRows.filter((player) => player.team_id === team.id); const ownPaid = paymentStatuses[`${team.id}:${session?.user.id}`] === "paid"; return <View key={team.id} style={styles.teamBox}>
        {showCategoryToggle ? <>
          <Text style={styles.cardLabel}>JOUKKUE</Text>
          <Text style={styles.teamName}>{team.name}</Text>
        </> : <View style={styles.teamHeaderRow}>
          <View>
            <Text style={styles.cardLabel}>JOUKKUE</Text>
            <Text style={styles.teamName}>{team.name}</Text>
          </View>
          {showTeamCategoryLabel ? <View style={styles.teamHeaderRight}>
            <Text style={styles.cardLabel}>SARJA</Text>
            <Text style={styles.season}>{categoryLabels[team.category] ?? team.category}</Text>
          </View> : null}
        </View>}
        <View style={styles.rosterList}>
          {teamPlayers.map((player) => <Text key={player.player_id} style={styles.rosterRow}>
            {player.first_name} {player.last_name}{player.is_captain ? " (C)" : ""}
          </Text>)}
        </View>
        {ownPaid && team.leagueStatus === "ongoing" ? null : ownPaid ? <View style={styles.paidBadge}><Text style={styles.paidBadgeText}>✓ Osallistumismaksu maksettu</Text></View> : <>
          <Pressable style={styles.payButton} onPress={() => void payOwnFee(team)} disabled={payingTeamId === team.id}>
            {payingTeamId === team.id ? <ActivityIndicator color={colors.surface} /> : <Text style={styles.payButtonText}>Maksa osallistuminen ({PARTICIPATION_FEE} €)</Text>}
          </Pressable>
          <Text style={styles.payNoteText}>Osallistumismaksu tulee maksaa ennen liigan alkua</Text>
        </>}
        {team.leagueStatus === "ongoing" && team.groupId ? <GroupMatches teamId={team.id} teamName={team.name} ownGroupName={team.groupName} /> : null}
      </View>; })}
      {payError ? <Text style={styles.payErrorText}>{payError}</Text> : null}
      {canRegisterOtherCategory && openLeague ? <Pressable style={styles.browseButton} onPress={() => router.push({ pathname: `/league/${openLeague.id}/register`, params: { category: missingCategory } } as never)}><Text style={styles.browseText}>{registerMissingLabel}</Text><Text style={styles.arrow}>→</Text></Pressable> : null}
    </View>}
    </View>
    </ScrollView>
  </View>;
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.canvas },
  pageWeb: { paddingBottom: 3 },
  dashboard: { flex: 1, flexDirection: "row", minHeight: 0 },
  dashboardColumn: { minWidth: 0, minHeight: 0 },
  dashboardColumnDivider: { borderLeftWidth: 1, borderLeftColor: colors.line },
  homeColumn: { flex: 1.15 },
  standingsColumn: { flex: 1 },
  chatColumn: { flex: 1.1 },
  dashboardTabRow: { flexDirection: "row", backgroundColor: colors.canvas, borderBottomWidth: 1, borderBottomColor: colors.line },
  dashboardTab: { flex: 1, alignItems: "center", paddingTop: 14, paddingBottom: 6, borderBottomWidth: 2, borderBottomColor: "transparent", marginBottom: -1 },
  dashboardTabSelected: { borderBottomColor: colors.green },
  dashboardTabText: { color: colors.muted, fontSize: 10, fontWeight: "900", letterSpacing: 1.1 },
  dashboardTabTextSelected: { color: colors.green },
  dashboardTabLabel: { flexDirection: "row", alignItems: "center", gap: 6 },
  // As the tab bar's chat dot in (tabs)/_layout.tsx.
  unreadDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.coral },
  hidden: { display: "none" },
  dashboardColumnTitle: { color: colors.muted, fontSize: 10, fontWeight: "900", letterSpacing: 1.1, paddingHorizontal: 22, paddingTop: 14, paddingBottom: 6, backgroundColor: colors.canvas, borderBottomWidth: 1, borderBottomColor: colors.line },
  dashboardColumnBody: { flex: 1, minHeight: 0 },
  scroll: { flex: 1 },
  content: { paddingBottom: 32 },
  scrollBody: { paddingHorizontal: 22, paddingTop: 10 },
  scrollBodyWithFixedHeader: { paddingTop: 0 },
  fixedHeader: { paddingHorizontal: 22, paddingTop: 27, paddingBottom: 16, backgroundColor: colors.canvas },
  inviteSuccessBackdrop: { flex: 1, backgroundColor: "rgba(0, 0, 0, 0.6)", alignItems: "center", justifyContent: "center", padding: 24 },
  inviteSuccessBox: { backgroundColor: colors.mint, borderRadius: 18, paddingTop: 38, paddingBottom: 28, paddingHorizontal: 26, width: "100%", maxWidth: 440, alignItems: "center" },
  inviteSuccessClose: { position: "absolute", top: 12, right: 16, padding: 6 },
  inviteSuccessCloseText: { color: colors.greenBright, fontSize: 24, lineHeight: 24, fontWeight: "700" },
  inviteSuccessText: { color: colors.greenBright, fontSize: 15, fontWeight: "800", lineHeight: 21, textAlign: "center", marginTop: 8 },
  inviteSuccessButton: { backgroundColor: colors.green, borderRadius: 12, paddingVertical: 13, paddingHorizontal: 28, marginTop: 20 },
  inviteSuccessButtonText: { color: colors.surface, fontWeight: "800", fontSize: 14 },
  invites: { marginTop: 18, gap: 12 },
  inviteTitle: { color: colors.ink, fontSize: 16, fontWeight: "800" },
  inviteCopy: { color: colors.muted, fontSize: 13, marginTop: 5 },
  inviteDates: { color: colors.muted, fontSize: 13, marginTop: 3 },
  inviteActions: { flexDirection: "row", gap: 8, marginTop: 14 },
  inviteAccept: { flex: 1, backgroundColor: colors.green, borderRadius: 12, paddingVertical: 13, alignItems: "center" },
  inviteAcceptText: { color: colors.surface, fontWeight: "800", fontSize: 13 },
  inviteDecline: { flex: 1, borderWidth: 1, borderColor: colors.line, borderRadius: 12, paddingVertical: 13, alignItems: "center" },
  inviteDeclineText: { color: colors.coral, fontWeight: "800", fontSize: 13 },
  inviteLoading: { marginTop: 14 },
  inviteError: { color: colors.coral, fontSize: 12, lineHeight: 18, marginTop: 10 },
  emptyCopy: { color: colors.muted, fontSize: 14, lineHeight: 21 },
  browseButton: { backgroundColor: colors.green, borderRadius: 13, padding: 15, marginTop: 19, flexDirection: "row", alignItems: "center" },
  browseText: { color: colors.surface, fontWeight: "800" },
  openLeagueCard: { marginTop: 4 },
  browseTitle: { color: colors.ink, fontSize: 21, fontWeight: "800", marginBottom: 4 },
  browseCard: { paddingVertical: 18, borderBottomWidth: 1, borderBottomColor: colors.line },
  browseLeagueName: { color: colors.ink, fontSize: 18, fontWeight: "900" },
  browseLeagueMeta: { color: colors.greenBright, fontSize: 12, fontWeight: "800", marginTop: 4 },
  categoryRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 8, gap: 8 },
  categoryText: { color: colors.greenBright, fontSize: 13, fontWeight: "800" },
  playerCountTextRow: { color: colors.coral, fontSize: 11, fontWeight: "900", letterSpacing: 0.3, marginTop: 8 },
  infoButtonsInline: { flexDirection: "row", gap: 8 },
  infoTextButton: { borderWidth: 1, borderColor: colors.green, borderRadius: 10, paddingVertical: 9, paddingHorizontal: 12, alignItems: "center" },
  infoTextButtonLabel: { color: colors.green, fontSize: 12, fontWeight: "800" },
  leagueCard: { marginTop: 4, marginBottom: 12 },
  cardLabel: { color: colors.muted, fontSize: 9, letterSpacing: 1.1, fontWeight: "900", marginTop: 15 },
  teamBox: { backgroundColor: colors.canvas, borderRadius: 14, borderWidth: 1, borderColor: colors.line, padding: 16, marginTop: 16 },
  categoryToggle: { flexDirection: "row", gap: 9 },
  categoryToggleButton: { flex: 1, height: 42, borderRadius: 10, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" },
  categoryToggleButtonSelected: { backgroundColor: colors.green, borderColor: colors.green },
  categoryToggleText: { color: colors.ink, fontWeight: "900", fontSize: 13 },
  categoryToggleTextSelected: { color: colors.surface },
  teamName: { color: colors.ink, fontSize: 16, fontWeight: "800", marginTop: 5 },
  teamHeaderRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" },
  teamHeaderRight: { alignItems: "flex-end" },
  season: { color: colors.muted, fontSize: 13, marginTop: 5 },
  dateRow: { flexDirection: "row", flexWrap: "wrap", gap: 24, rowGap: 12 },
  cardNote: { color: colors.green, backgroundColor: colors.mint, borderRadius: 12, padding: 13, marginTop: 20, fontSize: 13, lineHeight: 19, fontWeight: "700" },
  arrow: { color: colors.lime, fontSize: 20, marginLeft: "auto" },
  rosterList: { marginTop: 6 },
  rosterRow: { color: colors.ink, fontSize: 13, fontWeight: "700", marginTop: 3 },
  paidBadge: { backgroundColor: colors.mint, borderRadius: 12, paddingVertical: 12, paddingHorizontal: 14, marginTop: 12, alignItems: "center" },
  paidBadgeText: { color: colors.greenBright, fontWeight: "800", fontSize: 13 },
  payButton: { backgroundColor: colors.green, borderRadius: 13, padding: 15, marginTop: 12, alignItems: "center" },
  payButtonText: { color: colors.surface, fontWeight: "800", fontSize: 14 },
  payNoteText: { color: colors.muted, fontSize: 12, marginTop: 8, textAlign: "center" },
  payErrorText: { color: colors.coral, fontSize: 12, marginTop: 8 },
});