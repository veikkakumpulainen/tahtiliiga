import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from "react";
import { type StyleProp, useWindowDimensions, View, type ViewStyle } from "react-native";

// The wide web dashboard (home.tsx) is three columns side by side. Each
// column measures where it sits in the window and shares that with its
// content, so the content's modals (match editor, league info, round
// schedule, chat dialogs, ...) open over their own column instead of the
// window's center. Null everywhere else: phones and narrow windows keep the
// centered modals.
export type ColumnFrame = { left: number; width: number };

const DashboardColumnContext = createContext<ColumnFrame | null>(null);
// True inside any dashboard column, even before its first measurement.
const InDashboardContext = createContext(false);

// Inside the dashboard everything is on the home route, so a link into a
// chat thread should only set that route's params (the chat column reads
// them) - navigating to the chat tab would blur and refocus home and make
// every column reload.
export function useInDashboard() {
  return useContext(InDashboardContext);
}

export function DashboardColumn({ style, children }: { style?: StyleProp<ViewStyle>; children: ReactNode }) {
  const ref = useRef<View>(null);
  const [frame, setFrame] = useState<ColumnFrame | null>(null);
  const measure = useCallback(() => ref.current?.measureInWindow((x, _y, width) => {
    setFrame((current) => current && current.left === x && current.width === width ? current : { left: x, width });
  }), []);
  // The centered page can move without the column's own layout changing.
  const { width: windowWidth } = useWindowDimensions();
  useEffect(() => { measure(); }, [windowWidth, measure]);
  return <View ref={ref} onLayout={measure} style={style}>
    <InDashboardContext.Provider value={true}>
      <DashboardColumnContext.Provider value={frame}>{children}</DashboardColumnContext.Provider>
    </InDashboardContext.Provider>
  </View>;
}

// Side padding for a modal's full-window backdrop that leaves just the
// column for its content (plus `gutter` on both sides, for centered cards).
// Null outside the dashboard, so `[styles.backdrop, inset]` is a no-op there.
export function useColumnInset(gutter = 0): ViewStyle | null {
  const frame = useContext(DashboardColumnContext);
  const { width: windowWidth } = useWindowDimensions();
  if (!frame) return null;
  return { paddingLeft: frame.left + gutter, paddingRight: Math.max(0, windowWidth - frame.left - frame.width) + gutter };
}
