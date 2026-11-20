import { useState } from "react";
import { router } from "expo-router";
import { Image, Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useSelectedLeague } from "../context/SelectedLeagueContext";
import { colors } from "../theme";

const logo = require("../../assets/images/tahtiliigalogo.png");

export const leagueStatusLabels: Record<string, string> = {
  upcoming: "Ilmoittautuminen aukeaa pian",
  registration_open: "Ilmoittautuminen auki",
  registration_closed: "Ilmoittautuminen suljettu",
  ongoing: "Käynnissä",
  finished: "Päättynyt",
};

// The wide web dashboard has no tab bar: its header links to the Muu page
// ("menu"), and the Muu page's header links back to the dashboard ("back").
export default function ScreenHeader({ wideNav }: { wideNav?: "menu" | "back" }) {
  const insets = useSafeAreaInsets();
  const { allLeagues, myLeagues, selectedLeague, hasExplicitSelection, selectLeague } = useSelectedLeague();
  const [pickerOpen, setPickerOpen] = useState(false);
  // Until the user is in a league or picks one, the header shows the brand
  // instead of whichever league the app falls back to (home lists them all).
  const inUnfinishedLeague = myLeagues.some((league) => league.status !== "finished");
  const showsLeague = (inUnfinishedLeague || hasExplicitSelection) && Boolean(selectedLeague);
  const title = showsLeague && selectedLeague?.name ? selectedLeague.name : "Tähtiliiga";
  const canPick = allLeagues.length > 0;

  // One flat list in the context's most-relevant-first order: a city only
  // runs one league at a time, so grouping by city adds nothing.
  const myLeagueIds = new Set(myLeagues.map((league) => league.id));

  const pick = (leagueId: string) => {
    selectLeague(leagueId);
    setPickerOpen(false);
  };

  return <View style={[styles.header, { paddingTop: insets.top + 16 }]}>
    <Image source={logo} style={styles.logo} resizeMode="cover" />
    <Pressable disabled={!canPick} onPress={() => setPickerOpen(true)} accessibilityRole="button" accessibilityLabel="Vaihda liigaa" style={styles.titleButton}>
      <Text style={styles.brand} numberOfLines={1}>{title}</Text>
      {canPick ? <Text style={styles.chevron}>▾</Text> : null}
    </Pressable>
    {wideNav ? <Pressable onPress={() => router.navigate(wideNav === "menu" ? "/(tabs)/info" : "/(tabs)/home")} accessibilityRole="button" style={({ pressed }) => [styles.navButton, pressed && styles.navButtonPressed]}>
      <Text style={styles.navButtonText}>{wideNav === "menu" ? "☰  Muu" : "←  Takaisin"}</Text>
    </Pressable> : null}
    <Modal visible={pickerOpen} transparent animationType="fade" onRequestClose={() => setPickerOpen(false)}>
      <Pressable style={styles.backdrop} onPress={() => setPickerOpen(false)}>
        <Pressable style={styles.sheet} onPress={(event) => event.stopPropagation()}>
          <View style={styles.sheetHeader}>
            <Text style={styles.sheetTitle}>Valitse liiga</Text>
            <Pressable onPress={() => setPickerOpen(false)} accessibilityRole="button" accessibilityLabel="Sulje"><Text style={styles.sheetClose}>×</Text></Pressable>
          </View>
          <ScrollView showsVerticalScrollIndicator={false}>
            {allLeagues.map((league) => {
              const selected = showsLeague && league.id === selectedLeague?.id;
              return <Pressable key={league.id} onPress={() => pick(league.id)} style={[styles.leagueRow, selected && styles.leagueRowSelected]}>
                <View style={styles.leagueInfo}>
                  <Text style={styles.leagueName}>{league.name}</Text>
                  <View style={styles.leagueMetaRow}>
                    <Text style={[styles.leagueStatus, league.status === "ongoing" && styles.leagueStatusOngoing]}>{leagueStatusLabels[league.status] ?? league.status}</Text>
                    {myLeagueIds.has(league.id) ? <View style={styles.memberBadge}><Text style={styles.memberBadgeText}>Olet mukana</Text></View> : null}
                  </View>
                </View>
                {selected ? <Text style={styles.check}>✓</Text> : null}
              </Pressable>;
            })}
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  </View>;
}

const styles = StyleSheet.create({
  header: { backgroundColor: colors.green, paddingHorizontal: 22, paddingBottom: 16, flexDirection: "row", alignItems: "center", gap: 10 },
  logo: { width: 30, height: 30, borderRadius: 15 },
  titleButton: { flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 1 },
  brand: { color: colors.surface, fontSize: 16, fontWeight: "800", flexShrink: 1 },
  chevron: { color: colors.lime, fontSize: 14, fontWeight: "900" },
  navButton: { marginLeft: "auto", borderWidth: 1, borderColor: colors.lime, borderRadius: 10, paddingVertical: 7, paddingHorizontal: 14 },
  navButtonPressed: { backgroundColor: "rgba(0,0,0,0.15)" },
  navButtonText: { color: colors.lime, fontSize: 13, fontWeight: "800" },
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.5)", alignItems: "center", justifyContent: "center", padding: 20 },
  sheet: { backgroundColor: colors.surface, borderRadius: 18, padding: 18, width: "100%", maxWidth: 460, maxHeight: "80%" },
  sheetHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 6 },
  sheetTitle: { color: colors.ink, fontSize: 18, fontWeight: "800" },
  sheetClose: { color: colors.muted, fontSize: 26, lineHeight: 26, fontWeight: "600" },
  leagueRow: { flexDirection: "row", alignItems: "center", gap: 10, borderWidth: 1, borderColor: colors.line, borderRadius: 12, padding: 13, marginTop: 8 },
  leagueRowSelected: { borderColor: colors.green, backgroundColor: colors.mint },
  leagueInfo: { flex: 1 },
  leagueName: { color: colors.ink, fontSize: 14, fontWeight: "800" },
  leagueMetaRow: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8, marginTop: 5 },
  leagueStatus: { color: colors.muted, fontSize: 12, fontWeight: "700" },
  leagueStatusOngoing: { color: colors.greenBright },
  memberBadge: { backgroundColor: colors.green, borderRadius: 6, paddingHorizontal: 7, paddingVertical: 2 },
  memberBadgeText: { color: colors.lime, fontSize: 10, fontWeight: "900" },
  check: { color: colors.green, fontSize: 18, fontWeight: "900" },
});
