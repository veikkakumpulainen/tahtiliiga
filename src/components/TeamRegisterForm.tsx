import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useAuth } from "../hooks/useAuth";
import { supabase } from "../lib/supabase";
import { colors } from "../theme";

const levels = ["A", "B", "C", "D", "E", "Aloittelija"] as const;
const categories = [["avoin", "Avoin"], ["mixty", "Mixty"]] as const;
type Player = { id: string; first_name: string; last_name: string; player_code: number };

type Props = {
  leagueId: string;
  defaultCategory?: string;
  onRegistered?: () => void;
  // Shows a Peruuta button under the submit button (disabled while saving).
  onCancel?: () => void;
  // "modal": white web modal, fields on the canvas colour.
  // "screen": full mobile screen on the canvas colour, fields white.
  variant?: "modal" | "screen";
};

export default function TeamRegisterForm({ leagueId, defaultCategory, onRegistered, onCancel, variant = "modal" }: Props) {
  const styles = variant === "screen" ? screenStyles : modalStyles;
  const { session } = useAuth();
  const [teamName, setTeamName] = useState("");
  const [category, setCategory] = useState<string>(defaultCategory ?? "");
  const [skillLevel, setSkillLevel] = useState<string>("");
  const [skillDescription, setSkillDescription] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<Player[]>([]);
  const [selectedPlayers, setSelectedPlayers] = useState<Player[]>([]);
  const [captainId, setCaptainId] = useState<string | null>(session?.user.id ?? null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const searchPlayers = async (query: string) => {
    if (!supabase) return;
    setSearching(true);
    setError("");
    const { data, error: searchError } = await supabase.rpc("search_profiles_by_name", { search_query: query, target_league_id: leagueId, target_category: category });
    setSearching(false);
    if (searchError) {
      setError(`Pelaajahaku epäonnistui: ${searchError.message}`);
      return;
    }
    setSearchResults(((data ?? []) as Player[]).filter((player) => player.id !== session?.user.id && !selectedPlayers.some((selected) => selected.id === player.id)));
  };

  useEffect(() => {
    const query = searchQuery.trim();
    if (query.length < 2) {
      setSearchResults([]);
      return;
    }
    const timeout = setTimeout(() => void searchPlayers(query), 350);
    return () => clearTimeout(timeout);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchQuery]);

  const selectPlayer = (player: Player) => {
    if (selectedPlayers.length >= 2) return;
    setSelectedPlayers((current) => [...current, player]);
    setSearchResults((current) => current.filter((result) => result.id !== player.id));
    setSearchQuery("");
  };

  const removePlayer = (playerId: string) => {
    setSelectedPlayers((current) => current.filter((player) => player.id !== playerId));
    if (captainId === playerId) setCaptainId(session?.user.id ?? null);
  };

  const registerTeam = async () => {
    if (!supabase || !session?.user.id || !leagueId) {
      setError("Kirjautuminen tai Supabase-yhteys puuttuu.");
      return;
    }
    if (!teamName.trim()) {
      setError("Anna joukkueelle nimi.");
      return;
    }
    if (!category) {
      setError("Valitse sarja: Avoin vai Mixty.");
      return;
    }
    if (!skillLevel) {
      setError("Valitse joukkueen taitotaso.");
      return;
    }
    if (selectedPlayers.length === 0) {
      setError("Hae ja lisää vähintään yksi pelikaveri.");
      return;
    }
    if (!captainId) {
      setError("Valitse joukkueelle kapteeni.");
      return;
    }
    setSaving(true);
    setError("");
    const memberIds = [session.user.id, ...selectedPlayers.map((player) => player.id)];
    const { error: membersError } = await supabase.rpc("create_team_with_members", {
      target_league_id: leagueId,
      team_name: teamName.trim(),
      team_skill_level: skillLevel,
      team_skill_description: skillDescription.trim(),
      target_captain_id: captainId,
      member_ids: memberIds,
      target_category: category,
    });
    setSaving(false);
    if (membersError) {
      setError(membersError.message.includes("Email not confirmed") ? "Vahvista sähköpostiosoitteesi ennen ilmoittautumista. Tarkista sähköpostisi." : membersError.message.includes("mies- että naispelaaja") ? membersError.message : `Joukkueen luonti epäonnistui: ${membersError.message}`);
      return;
    }
    if (onRegistered) onRegistered();
  };

  const captainChoices = [{ id: session?.user.id ?? "", name: "Minä" }, ...selectedPlayers.map((player) => ({ id: player.id, name: `${player.first_name} ${player.last_name}` }))];

  return <View>
    <Text style={styles.label}>JOUKKUEEN NIMI</Text>
    <TextInput value={teamName} onChangeText={setTeamName} placeholder="Esim. Padel Tähdet" placeholderTextColor={colors.muted} style={styles.input} />

    <Text style={styles.label}>SARJA</Text>
    <View style={styles.categories}>{categories.map(([value, label]) => <Pressable key={value} onPress={() => setCategory(value)} style={[styles.category, category === value && styles.categorySelected]}><Text style={[styles.categoryText, category === value && styles.categoryTextSelected]}>{label}</Text></Pressable>)}</View>

    <Text style={styles.label}>PELAAJIEN HAKU</Text>
    <Text style={styles.hint}>Lisää pelikaverisi (Tähtiliigaprofiili vaaditaan)</Text>
    <View style={styles.searchRow}><TextInput value={searchQuery} onChangeText={setSearchQuery} placeholder="Hae nimellä" placeholderTextColor={colors.muted} style={[styles.input, styles.searchInput]} />{searching ? <ActivityIndicator color={colors.green} /> : null}</View>
    {searchResults.map((player) => <Pressable key={player.id} onPress={() => selectPlayer(player)} disabled={selectedPlayers.length >= 2} style={styles.result}><Text style={styles.resultText}>{player.first_name} {player.last_name} · #{player.player_code}</Text><Text style={styles.resultAdd}>Lisää</Text></Pressable>)}

    <Text style={styles.label}>JOUKKUEEN PELAAJAT</Text>
    <Text style={styles.member}>Minä</Text>
    {selectedPlayers.map((player) => <View key={player.id} style={styles.memberRow}><Text style={styles.member}>{player.first_name} {player.last_name} · #{player.player_code}</Text><Pressable onPress={() => removePlayer(player.id)}><Text style={styles.remove}>Poista</Text></Pressable></View>)}

    <Text style={styles.label}>KAPTEENI</Text>
    <View style={styles.captains}>{captainChoices.map((choice) => <Pressable key={choice.id} onPress={() => setCaptainId(choice.id)} style={[styles.captain, captainId === choice.id && styles.captainSelected]}><Text style={[styles.captainText, captainId === choice.id && styles.captainTextSelected]}>{choice.name}</Text></Pressable>)}</View>

    <Text style={styles.label}>ARVIOITU JOUKKUEENNE TAITOTASO</Text>
    <View style={styles.levels}>{levels.map((level) => <Pressable key={level} onPress={() => setSkillLevel(level)} style={[styles.level, level === "Aloittelija" && styles.levelWide, skillLevel === level && styles.levelSelected]}><Text style={[styles.levelText, level === "Aloittelija" && styles.levelTextSmall, skillLevel === level && styles.levelTextSelected]}>{level}</Text></Pressable>)}</View>

    <Text style={styles.label}>LISÄTIETOA TAITOTASOSTA (valinnainen)</Text>
    <TextInput value={skillDescription} onChangeText={setSkillDescription} multiline placeholder="Kerro lyhyesti lisää joukkueenne taitotasosta. Esim. millä tasolla kilpailette kansallisissa tai montako peliä teillä on takana?" placeholderTextColor={colors.muted} style={[styles.input, styles.textarea]} />
    {error ? <Text style={styles.error}>{error}</Text> : null}
    <Pressable style={styles.button} onPress={() => void registerTeam()} disabled={saving}>{saving ? <ActivityIndicator color={colors.surface} /> : <Text style={styles.buttonText}>Lähetä ilmoittautuminen</Text>}</Pressable>
    {onCancel ? <Pressable onPress={onCancel} style={styles.cancel} disabled={saving}><Text style={styles.cancelText}>Peruuta</Text></Pressable> : null}
  </View>;
}

const modalStyles = StyleSheet.create({
  label: { color: colors.muted, fontSize: 9, letterSpacing: 1, fontWeight: "900", marginTop: 13, marginBottom: 7 },
  hint: { color: colors.muted, fontSize: 12, lineHeight: 17, marginBottom: 8 },
  input: { backgroundColor: colors.canvas, borderWidth: 1, borderColor: colors.line, borderRadius: 10, color: colors.ink, fontSize: 15, padding: 14 },
  textarea: { minHeight: 140, textAlignVertical: "top" },
  searchRow: { flexDirection: "row", gap: 8, alignItems: "center" }, searchInput: { flex: 1 },
  result: { alignItems: "center", backgroundColor: colors.canvas, borderColor: colors.line, borderRadius: 10, borderWidth: 1, flexDirection: "row", justifyContent: "space-between", marginTop: 7, padding: 12 },
  resultText: { color: colors.ink, fontWeight: "700" }, resultAdd: { color: colors.green, fontSize: 12, fontWeight: "800" },
  member: { color: colors.ink, backgroundColor: colors.canvas, borderRadius: 10, fontSize: 13, fontWeight: "700", marginTop: 7, padding: 12 },
  memberRow: { alignItems: "center", flexDirection: "row", gap: 8 }, remove: { color: colors.coral, fontSize: 12, fontWeight: "800" },
  captains: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  captain: { backgroundColor: colors.canvas, borderWidth: 1, borderColor: colors.line, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 12 },
  captainSelected: { backgroundColor: colors.green, borderColor: colors.green },
  captainText: { color: colors.ink, fontSize: 13, fontWeight: "700" }, captainTextSelected: { color: colors.surface },
  categories: { flexDirection: "row", gap: 8 },
  category: { flex: 1, height: 42, borderRadius: 10, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.canvas, alignItems: "center", justifyContent: "center" },
  categorySelected: { backgroundColor: colors.green, borderColor: colors.green },
  categoryText: { color: colors.ink, fontWeight: "800", fontSize: 13 }, categoryTextSelected: { color: colors.surface },
  levels: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  level: { minWidth: 48, height: 42, borderRadius: 10, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.canvas, alignItems: "center", justifyContent: "center", paddingHorizontal: 12 },
  levelWide: { width: "auto" },
  levelSelected: { backgroundColor: colors.green, borderColor: colors.green },
  levelText: { color: colors.ink, fontWeight: "800", fontSize: 12 }, levelTextSmall: {}, levelTextSelected: { color: colors.surface },
  error: { color: colors.coral, fontSize: 12, lineHeight: 18, marginTop: 14 },
  button: { backgroundColor: colors.green, borderRadius: 8, padding: 16, alignItems: "center", marginTop: 22 },
  buttonText: { color: colors.surface, fontSize: 15, fontWeight: "900" },
  cancel: { alignItems: "center", padding: 16 }, cancelText: { color: colors.muted, fontWeight: "800" },
});

const screenStyles = StyleSheet.create({
  label: { color: colors.muted, fontSize: 9, letterSpacing: 1, fontWeight: "900", marginTop: 17, marginBottom: 7 },
  hint: { color: colors.muted, fontSize: 12, lineHeight: 17, marginBottom: 8 },
  input: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, borderRadius: 12, color: colors.ink, padding: 14 },
  textarea: { minHeight: 140, textAlignVertical: "top" },
  searchRow: { flexDirection: "row", gap: 8, alignItems: "center" }, searchInput: { flex: 1 },
  result: { alignItems: "center", backgroundColor: colors.surface, borderColor: colors.line, borderRadius: 10, borderWidth: 1, flexDirection: "row", justifyContent: "space-between", marginTop: 7, padding: 12 },
  resultText: { color: colors.ink, fontWeight: "700" }, resultAdd: { color: colors.green, fontSize: 12, fontWeight: "800" },
  member: { color: colors.ink, backgroundColor: colors.surface, borderRadius: 10, fontSize: 13, fontWeight: "700", marginTop: 7, padding: 12 },
  memberRow: { alignItems: "center", flexDirection: "row", gap: 8 }, remove: { color: colors.coral, fontSize: 12, fontWeight: "800" },
  captains: { gap: 8 },
  captain: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, borderRadius: 10, padding: 12 },
  captainSelected: { backgroundColor: colors.green, borderColor: colors.green },
  captainText: { color: colors.ink, fontSize: 13, fontWeight: "700" }, captainTextSelected: { color: colors.surface },
  categories: { flexDirection: "row", gap: 9 },
  category: { flex: 1, height: 42, borderRadius: 10, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" },
  categorySelected: { backgroundColor: colors.green, borderColor: colors.green },
  categoryText: { color: colors.ink, fontWeight: "900", fontSize: 13 }, categoryTextSelected: { color: colors.surface },
  levels: { flexDirection: "row", flexWrap: "wrap", gap: 9 },
  level: { width: 48, height: 42, borderRadius: 10, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center", paddingHorizontal: 6 },
  levelWide: { width: "auto" },
  levelSelected: { backgroundColor: colors.green, borderColor: colors.green },
  levelText: { color: colors.ink, fontWeight: "900" }, levelTextSmall: { fontSize: 12 }, levelTextSelected: { color: colors.surface },
  error: { color: colors.coral, fontSize: 12, lineHeight: 18, marginTop: 12 },
  button: { backgroundColor: colors.green, borderRadius: 13, alignItems: "center", padding: 16, marginTop: 22 },
  buttonText: { color: colors.surface, fontSize: 14, fontWeight: "800" },
  cancel: { alignItems: "center", padding: 16 }, cancelText: { color: colors.muted, fontWeight: "800" },
});
