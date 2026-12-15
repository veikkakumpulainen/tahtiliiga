import { Link, router, useLocalSearchParams } from "expo-router";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import ScreenHeader from "../../../components/ScreenHeader";
import TeamRegisterForm from "../../../components/TeamRegisterForm";
import { useAuth } from "../../../hooks/useAuth";
import { colors } from "../../../theme";

export default function TeamRegistrationScreen() {
  const { id: leagueId, category: defaultCategory } = useLocalSearchParams<{ id: string; category?: string }>();
  const { session, loading: authLoading } = useAuth();

  // Production web has its own landing page (index.web.tsx) with its own
  // team registration modal. Dev/preview builds still allow it, for testing.

  if (authLoading) return <View style={styles.loading}><ActivityIndicator color={colors.green} /></View>;

  if (!session) {
    const redirect = `/league/${leagueId}/register`;
    return <View style={styles.page}>
      <ScreenHeader />
      <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
      <View style={styles.body}>
        <View style={styles.authPrompt}>
          <Text style={styles.authTitle}>Kirjaudu sisään ilmoittautuaksesi</Text>
          <Text style={styles.authCopy}>Joukkueen ilmoittautuminen vaatii käyttäjätilin. Kirjaudu sisään tai luo tili jatkaaksesi tämän liigan ilmoittautumista.</Text>
          <Link href={{ pathname: "/(auth)/login", params: { redirect } }} asChild><Pressable style={styles.button}><Text style={styles.buttonText}>Kirjaudu sisään</Text></Pressable></Link>
          <Link href={{ pathname: "/(auth)/register", params: { redirect } }} asChild><Pressable style={styles.authSecondary}><Text style={styles.authSecondaryText}>Luo tili</Text></Pressable></Link>
        </View>
        <Pressable onPress={() => router.back()} style={styles.cancel}><Text style={styles.cancelText}>Peruuta</Text></Pressable>
      </View>
      </ScrollView>
    </View>;
  }

  return <View style={styles.page}>
    <ScreenHeader />
    <ScrollView style={styles.scroll} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
    <View style={styles.body}>
      <TeamRegisterForm variant="screen" leagueId={leagueId} defaultCategory={defaultCategory} onRegistered={() => router.replace("/(tabs)/home")} onCancel={() => router.back()} />
    </View>
    </ScrollView>
  </View>;
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.canvas }, scroll: { flex: 1 }, content: { paddingBottom: 40 }, body: { padding: 22, paddingTop: 22 }, loading: { flex: 1, backgroundColor: colors.canvas, alignItems: "center", justifyContent: "center" }, authPrompt: { backgroundColor: colors.surface, borderRadius: 18, padding: 20, marginTop: 12 }, authTitle: { color: colors.ink, fontSize: 18, fontWeight: "800" }, authCopy: { color: colors.muted, fontSize: 13, lineHeight: 19, marginTop: 8 }, authSecondary: { alignItems: "center", padding: 15, marginTop: 10 }, authSecondaryText: { color: colors.green, fontWeight: "800" }, button: { backgroundColor: colors.green, borderRadius: 13, alignItems: "center", padding: 16, marginTop: 22 }, buttonText: { color: colors.surface, fontSize: 14, fontWeight: "800" }, cancel: { alignItems: "center", padding: 16 }, cancelText: { color: colors.muted, fontWeight: "800" },
});
