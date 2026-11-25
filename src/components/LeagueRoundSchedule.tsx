import { useEffect, useState } from "react";
import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { useColumnInset } from "../context/DashboardColumnContext";
import { formatFinnishDate } from "../lib/dates";
import { supabase } from "../lib/supabase";
import { colors } from "../theme";

type LeagueRound = { id: string; name: string; start_date: string; end_date: string; round_type: "regular" | "qualification" };

// Qualification rounds are shown nested under the regular round that precedes
// them (smaller, indented) so the normal rounds stand out. Any qualification
// rounds before the first regular round form a leading group with no parent.
type RoundGroup = { parent: LeagueRound | null; qualifiers: LeagueRound[] };

function groupRounds(rounds: LeagueRound[]): RoundGroup[] {
  const groups: RoundGroup[] = [];
  for (const round of rounds) {
    if (round.round_type === "qualification") {
      const current = groups[groups.length - 1];
      if (current) current.qualifiers.push(round);
      else groups.push({ parent: null, qualifiers: [round] });
    } else {
      groups.push({ parent: round, qualifiers: [] });
    }
  }
  return groups;
}

type Props = { leagueId: string } & ({ visible?: undefined; onClose?: undefined } | { visible: boolean; onClose: () => void });

// Normally renders its own trigger button + modal. Pass `visible`/`onClose`
// to control the modal externally instead (e.g. from a button that lives
// elsewhere, like ScreenHeader's calendar icon) - in that mode the internal
// trigger button is skipped.
export default function LeagueRoundSchedule({ leagueId, visible: controlledVisible, onClose }: Props) {
  const isControlled = controlledVisible !== undefined;
  const [internalVisible, setInternalVisible] = useState(false);
  const visible = isControlled ? controlledVisible : internalVisible;
  const close = () => { if (isControlled) onClose(); else setInternalVisible(false); };
  const [rounds, setRounds] = useState<LeagueRound[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const columnInset = useColumnInset();

  useEffect(() => {
    if (!visible || !supabase) return;
    setLoading(true);
    setError("");
    void supabase
      .from("league_rounds")
      .select("id,name,start_date,end_date,round_type")
      .eq("league_id", leagueId)
      .order("start_date")
      .then(({ data, error: loadError }) => {
        setRounds((data ?? []) as LeagueRound[]);
        setError(loadError?.message ?? "");
        setLoading(false);
      });
  }, [leagueId, visible]);

  return <>
    {!isControlled ? <Pressable onPress={() => setInternalVisible(true)} style={styles.button} accessibilityRole="button">
      <Text style={styles.buttonText}>Näytä kierrosten aikataulu</Text>
      <Text style={styles.arrow}>→</Text>
    </Pressable> : null}
    <Modal visible={visible} transparent animationType="slide" onRequestClose={close}>
      <Pressable style={[styles.backdrop, columnInset]} onPress={close}>
        <Pressable style={styles.modal} onPress={(event) => event.stopPropagation()}>
          <View style={styles.header}>
            <View><Text style={styles.eyebrow}>LIIGAN AIKATAULU</Text><Text style={styles.title}>Kierrokset</Text></View>
            <Pressable onPress={close} accessibilityRole="button" accessibilityLabel="Sulje aikataulu"><Text style={styles.close}>×</Text></Pressable>
          </View>
          {loading ? <ActivityIndicator color={colors.green} style={styles.loading} /> : error ? <Text style={styles.error}>Aikataulua ei voitu ladata: {error}</Text> : rounds.length === 0 ? <Text style={styles.empty}>Kierrosten aikataulua ei ole vielä julkaistu.</Text> : groupRounds(rounds).map((group, index) => <View key={group.parent?.id ?? `qualifiers-${index}`} style={styles.round}>
            {group.parent ? <>
              <Text style={styles.roundName}>{group.parent.name}</Text>
              <Text style={styles.dates}>{formatFinnishDate(group.parent.start_date)} - {formatFinnishDate(group.parent.end_date)}</Text>
            </> : null}
            {group.qualifiers.map((round) => <View key={round.id} style={styles.qualifierRound}>
              <Text style={styles.qualifierName}>{round.name}</Text>
              <Text style={styles.qualifierDates}>{formatFinnishDate(round.start_date)} - {formatFinnishDate(round.end_date)}</Text>
            </View>)}
          </View>)}
        </Pressable>
      </Pressable>
    </Modal>
  </>;
}

const styles = StyleSheet.create({
  button: { borderWidth: 1, borderColor: colors.green, borderRadius: 12, padding: 13, marginTop: 18, flexDirection: "row", alignItems: "center" },
  buttonText: { color: colors.green, fontSize: 13, fontWeight: "800" },
  arrow: { color: colors.green, fontSize: 18, marginLeft: "auto" },
  backdrop: { flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,0.5)" },
  modal: { width: "100%", maxWidth: 640, alignSelf: "center", backgroundColor: colors.surface, borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 22, paddingBottom: 34 },
  header: { alignItems: "center", flexDirection: "row", justifyContent: "space-between", gap: 16, marginBottom: 14 },
  eyebrow: { color: colors.greenBright, fontSize: 10, letterSpacing: 1, fontWeight: "900" },
  title: { color: colors.ink, fontSize: 23, fontWeight: "800", marginTop: 4 },
  close: { color: colors.green, fontSize: 28, lineHeight: 28, fontWeight: "700" },
  loading: { marginVertical: 28 },
  empty: { color: colors.muted, fontSize: 14, lineHeight: 21, paddingVertical: 14 },
  error: { color: colors.coral, fontSize: 13, lineHeight: 20, paddingVertical: 14 },
  round: { borderTopWidth: 1, borderTopColor: colors.line, paddingVertical: 15 },
  roundName: { color: colors.ink, fontSize: 16, fontWeight: "800" },
  dates: { color: colors.green, fontSize: 13, fontWeight: "700", marginTop: 6 },
  qualifierRound: { marginTop: 10, marginLeft: 14, paddingLeft: 10, borderLeftWidth: 2, borderLeftColor: colors.line },
  qualifierName: { color: colors.muted, fontSize: 13, fontWeight: "700" },
  qualifierDates: { color: colors.muted, fontSize: 11, fontWeight: "600", marginTop: 2 },
});