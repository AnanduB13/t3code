import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";

import { AndroidAnchoredMenu } from "../../components/ui/AndroidAnchoredMenu.android";
import { SymbolView } from "../../components/ui/AppSymbol";
import { useAndroidControlSizing } from "../../components/ui/useAndroidControlSizing";
import { SpaceIcon } from "./SpaceIcon";
import type { SpaceMenu } from "./useSpaceMenu";

/** The Space switcher beside the project picker in both Android thread-list headers. */
export function MaterialSpacePicker({ openSpace, entries, onSelect }: SpaceMenu) {
  const gt = useGT();
  const { scale } = useAndroidControlSizing();
  const label = openSpace?.name ?? gt`All Spaces`;
  return (
    <AndroidAnchoredMenu
      actions={entries.map((entry) => ({
        id: entry.id,
        title: entry.title,
        state: entry.selected ? ("on" as const) : undefined,
      }))}
      onPressAction={({ nativeEvent }) => {
        const entry = entries.find((candidate) => candidate.id === nativeEvent.event);
        if (entry) onSelect(entry);
      }}
      renderLeadingAction={(action) => {
        const entry = entries.find((candidate) => candidate.id === action.id);
        if (entry === undefined) return null;
        return entry.action === "open" && entry.space !== null ? (
          <SpaceIcon icon={entry.space.icon} color={entry.space.color} size={20} />
        ) : (
          <SymbolView name={entry.symbol} size={20} tintColorClassName="accent-icon-muted" />
        );
      }}
    >
      {(open) => (
        <Pressable
          accessibilityLabel={gt`Space: ${{ space: label }}`}
          accessibilityRole="button"
          accessibilityState={{ selected: openSpace !== null }}
          onPress={open}
          className="min-h-12 justify-center active:opacity-70"
        >
          <View
            className={`items-center justify-center rounded-full ${openSpace ? "bg-secondary" : "bg-subtle"}`}
            style={{ width: 40 * scale, height: 40 * scale }}
          >
            {openSpace ? (
              <SpaceIcon icon={openSpace.icon} color={openSpace.color} size={20 * scale} />
            ) : (
              <SymbolView
                name="square.grid.2x2"
                size={20 * scale}
                tintColorClassName="accent-header-foreground"
              />
            )}
          </View>
        </Pressable>
      )}
    </AndroidAnchoredMenu>
  );
}
