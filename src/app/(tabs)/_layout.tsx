import { Redirect, Tabs } from "expo-router";
import { Platform, StyleSheet, Text, View } from "react-native";
import LoadingScreen from "../../components/LoadingScreen";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { colors, tabBarHeight } from "../../theme";
import { useAppColumn, useWideLayout, wideLayoutMaxWidth, appColumnMaxWidth } from "../../hooks/useAppColumn";
import { useAuth } from "../../hooks/useAuth";
import { useUnreadChat } from "../../hooks/useUnreadChat";
import { useWebAppAccess } from "../../hooks/useWebAppAccess";

const tabs = [["home", "Koti", "⌂"], ["leagues", "Liiga", "▥"], ["chat", "Chat", "💬"], ["info", "Muu", "☰"]] as const;

export default function TabLayout() {
  const { session, loading } = useAuth();
  const hasUnreadChat = useUnreadChat();
  const insets = useSafeAreaInsets();
  const appColumn = useAppColumn();
  const wide = useWideLayout();
  const webAccess = useWebAppAccess(Platform.OS === "web" ? session : null);
  if (loading) return <LoadingScreen />;
  if (Platform.OS === "web") {
    if (!webAccess) return <LoadingScreen />;
    if (!webAccess.inOngoingLeague && !webAccess.isAdmin) return <Redirect href="/" />;
  }
  // Android's edge-to-edge display (default since SDK 54+) means the tab bar's
  // declared height alone doesn't clear the device's own bottom inset (gesture
  // bar / home indicator) - without adding it here, screen content renders a
  // few pixels behind the tab bar's top edge during scroll.
  // Wide screens (web) would otherwise put labels beside the icons.
  // On the wide dashboard layout the Liiga and Chat tabs are part of Koti, so
  // they're hidden, and Muu keeps the phone-width column inside the wide page.
  return <View style={[styles.column, wide ? styles.wideColumn : appColumn]}><Tabs screenOptions={{ headerShown: false, tabBarLabelPosition: "below-icon", tabBarActiveTintColor: colors.green, tabBarInactiveTintColor: "#8C8577", tabBarStyle: wide ? { display: "none" } : { height: tabBarHeight + insets.bottom - 2, paddingTop: 8, paddingBottom: insets.bottom, borderTopColor: colors.line, backgroundColor: colors.surface }, tabBarLabelStyle: { fontSize: 11, fontWeight: "700", marginBottom: 10 } }}>
    {tabs.map(([name, title, icon]) => <Tabs.Screen key={name} name={name} options={{ title, ...(wide && (name === "leagues" || name === "chat") ? { href: null } : {}), ...(wide && name === "info" ? { sceneStyle: styles.narrowScene } : {}), tabBarIcon: ({ color, focused }) => <View>
      <Text style={{ color, fontSize: focused ? 25 : 23, fontWeight: "800" }}>{icon}</Text>
      {name === "chat" && hasUnreadChat ? <View style={styles.unreadDot} /> : null}
    </View> }} />)}
  </Tabs></View>;
}

const styles = StyleSheet.create({
  column: { flex: 1, backgroundColor: colors.canvas },
  wideColumn: { width: "100%", maxWidth: wideLayoutMaxWidth, alignSelf: "center", borderLeftWidth: 1, borderRightWidth: 1, borderColor: colors.line },
  narrowScene: { width: "100%", maxWidth: appColumnMaxWidth, alignSelf: "center", borderLeftWidth: 1, borderRightWidth: 1, borderColor: colors.line },
  unreadDot: { position: "absolute", top: -1, right: -3, width: 9, height: 9, borderRadius: 5, backgroundColor: colors.coral, borderWidth: 1.5, borderColor: colors.surface },
});