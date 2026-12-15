import type { MenuAction, MenuComponentProps } from "@react-native-menu/menu";
import { cloneElement, isValidElement, type ReactElement, type ReactNode, type Ref } from "react";
import { use, useEffect, useRef, useState } from "react";
import type {
  AccessibilityProps,
  PressableProps,
  StyleProp,
  ViewInstance,
  ViewStyle,
} from "react-native";
import { Pressable, ScrollView, View } from "react-native";
import { KeyboardController, useKeyboardState } from "react-native-keyboard-controller";

import { useHardwareBack } from "../../lib/backHandler";
import {
  deriveMenuHorizontalPlacement,
  deriveMenuVerticalPlacement,
} from "../../lib/menu-placement";
import { WindowHingeContext } from "../../native/window-hinge-context";
import { OverlayPortal } from "./OverlayPortal";
import { useAndroidControlSizing } from "./useAndroidControlSizing";
import { MenuPopup } from "./MenuPopup";

const SCREEN_MARGIN = 12;
const ANCHOR_GAP = 6;

// Freeze both snapshots at opening so keyboard and screen reflows cannot flip menu direction.
type AnchorSnapshot = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly keyboardWasVisible: boolean;
};

type OverlayFrame = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

export type AndroidAnchoredMenuProps = {
  readonly actions: readonly MenuAction[] | (() => readonly MenuAction[]);
  readonly title?: string;
  readonly onPressAction?: MenuComponentProps["onPressAction"];
  readonly renderLeadingAction?: (action: MenuAction) => ReactNode;
  readonly accessibilityLabel?: AccessibilityProps["accessibilityLabel"];
  readonly accessibilityHint?: AccessibilityProps["accessibilityHint"];
  readonly accessibilityState?: AccessibilityProps["accessibilityState"];
  readonly hitSlop?: PressableProps["hitSlop"];
  readonly className?: string;
  readonly style?: StyleProp<ViewStyle>;
  readonly children: ReactNode | ((open: () => void) => ReactNode);
};

type TriggerAccessibilityProps = {
  readonly accessible?: boolean;
  readonly accessibilityRole?: AccessibilityProps["accessibilityRole"];
  readonly accessibilityLabel?: AccessibilityProps["accessibilityLabel"];
  readonly accessibilityHint?: AccessibilityProps["accessibilityHint"];
  readonly accessibilityState?: AccessibilityProps["accessibilityState"];
  readonly importantForAccessibility?: AccessibilityProps["importantForAccessibility"];
  readonly hitSlop?: PressableProps["hitSlop"];
  readonly disabled?: boolean;
  readonly children?: ReactNode;
};

function stripTriggerAccessibility(node: ReactNode, depth = 0): ReactNode {
  if (depth >= 3) return node;
  if (Array.isArray(node)) {
    let changed = false;
    const next = node.map((child) => {
      const stripped = stripTriggerAccessibility(child, depth);
      if (stripped !== child) changed = true;
      return stripped;
    });
    return changed ? next : node;
  }
  if (!isValidElement(node)) return node;
  const element = node as ReactElement<TriggerAccessibilityProps>;
  const { accessibilityRole, accessibilityLabel, accessibilityHint, accessibilityState } =
    element.props;
  if (
    accessibilityRole !== undefined ||
    accessibilityLabel !== undefined ||
    accessibilityHint !== undefined ||
    accessibilityState !== undefined
  ) {
    return cloneElement(element, {
      accessible: false,
      accessibilityRole: undefined,
      accessibilityLabel: undefined,
      accessibilityHint: undefined,
      accessibilityState: undefined,
      importantForAccessibility: "no-hide-descendants",
    });
  }
  if (element.props.children !== undefined) {
    const nextChild = stripTriggerAccessibility(element.props.children, depth + 1);
    if (nextChild !== element.props.children) {
      return cloneElement(element, undefined, nextChild);
    }
  }
  return node;
}

function extractTriggerAccessibility(
  node: ReactNode,
  depth = 0,
  acc: {
    accessibilityLabel?: AccessibilityProps["accessibilityLabel"];
    accessibilityHint?: AccessibilityProps["accessibilityHint"];
    accessibilityState?: AccessibilityProps["accessibilityState"];
    hitSlop?: PressableProps["hitSlop"];
  } = {},
): TriggerAccessibilityProps {
  if (depth >= 3) return acc;
  if (Array.isArray(node)) {
    for (const child of node) {
      extractTriggerAccessibility(child, depth, acc);
    }
    return acc;
  }
  if (!isValidElement(node)) return acc;
  const element = node as ReactElement<TriggerAccessibilityProps>;
  const { accessibilityLabel, accessibilityHint, accessibilityState, hitSlop, disabled } =
    element.props;
  if (acc.accessibilityLabel === undefined && accessibilityLabel !== undefined) {
    acc.accessibilityLabel = accessibilityLabel;
  }
  if (acc.accessibilityHint === undefined && accessibilityHint !== undefined) {
    acc.accessibilityHint = accessibilityHint;
  }
  if (acc.accessibilityState === undefined) {
    const nextState = accessibilityState ?? (disabled !== undefined ? { disabled } : undefined);
    if (nextState !== undefined) acc.accessibilityState = nextState;
  }
  if (acc.hitSlop === undefined && hitSlop !== undefined) {
    acc.hitSlop = hitSlop;
  }
  if (
    acc.accessibilityLabel !== undefined &&
    acc.accessibilityHint !== undefined &&
    acc.accessibilityState !== undefined &&
    acc.hitSlop !== undefined
  ) {
    return acc;
  }
  if (element.props.children !== undefined) {
    extractTriggerAccessibility(element.props.children, depth + 1, acc);
  }
  return acc;
}

export function AndroidAnchoredMenu(props: AndroidAnchoredMenuProps) {
  const anchorNode = useRef<ViewInstance>(null);
  const [anchor, setAnchor] = useState<AnchorSnapshot | null>(null);
  const open = () => {
    const keyboardWasVisible = KeyboardController.isVisible();
    anchorNode.current?.measureInWindow((x, y, width, height) => {
      setAnchor({ x, y, width, height, keyboardWasVisible });
    });
  };

  // The open menu mounts inside the trigger so the native popup can be hosted on it;
  // its overlay is projected out of the tree. Nothing but the trigger mounts while closed.
  return (
    <MenuTrigger
      ref={anchorNode}
      className={props.className}
      style={props.style}
      title={props.title}
      accessibilityLabel={props.accessibilityLabel}
      accessibilityHint={props.accessibilityHint}
      accessibilityState={props.accessibilityState}
      hitSlop={props.hitSlop}
      onOpen={open}
      menu={
        anchor && (
          <OpenAnchoredMenu
            anchor={anchor}
            actions={typeof props.actions === "function" ? props.actions() : props.actions}
            title={props.title}
            onPressAction={props.onPressAction}
            renderLeadingAction={props.renderLeadingAction}
            close={() => setAnchor(null)}
          />
        )
      }
    >
      {props.children}
    </MenuTrigger>
  );
}

function MenuTrigger({
  ref,
  children,
  onOpen,
  menu,
  ...props
}: Pick<
  AndroidAnchoredMenuProps,
  | "className"
  | "style"
  | "children"
  | "title"
  | "accessibilityLabel"
  | "accessibilityHint"
  | "accessibilityState"
  | "hitSlop"
> & {
  readonly ref: Ref<ViewInstance>;
  readonly onOpen: () => void;
  readonly menu: ReactNode;
}) {
  if (typeof children === "function") {
    return (
      <View ref={ref} collapsable={false} className={props.className} style={props.style}>
        {children(onOpen)}
        {menu}
      </View>
    );
  }
  const triggerAccessibility = extractTriggerAccessibility(children);
  return (
    <Pressable
      ref={ref}
      accessibilityRole="button"
      accessibilityLabel={
        props.accessibilityLabel ?? triggerAccessibility.accessibilityLabel ?? props.title
      }
      accessibilityHint={props.accessibilityHint ?? triggerAccessibility.accessibilityHint}
      accessibilityState={props.accessibilityState ?? triggerAccessibility.accessibilityState}
      hitSlop={props.hitSlop ?? triggerAccessibility.hitSlop}
      className={props.className}
      collapsable={false}
      style={props.style}
      onPress={onOpen}
    >
      <View
        pointerEvents="none"
        accessible={false}
        importantForAccessibility="no-hide-descendants"
        accessibilityElementsHidden
      >
        {stripTriggerAccessibility(children)}
      </View>
      {menu}
    </Pressable>
  );
}

function OpenAnchoredMenu(
  props: Pick<AndroidAnchoredMenuProps, "title" | "onPressAction" | "renderLeadingAction"> & {
    readonly actions: readonly MenuAction[];
    readonly anchor: AnchorSnapshot;
    readonly close: () => void;
  },
) {
  const { anchor, close } = props;
  const { scale, menuWidth: desiredMenuWidth, menuItemHeight } = useAndroidControlSizing();
  const [path, setPath] = useState<readonly MenuAction[]>([]);
  const [overlay, setOverlay] = useState<OverlayFrame | null>(null);
  const windowHinge = use(WindowHingeContext);
  const overlayRef = useRef<ViewInstance>(null);
  const keyboard = useKeyboardState();
  const keyboardVisible = keyboard.isVisible;
  const keyboardHeight = keyboard.height;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- dismiss the in-window menu when its keyboard anchor disappears
  useEffect(() => {
    if (anchor.keyboardWasVisible && !keyboardVisible) close();
  }, [anchor.keyboardWasVisible, keyboardVisible, close]);

  const measureOverlay = () => {
    overlayRef.current?.measureInWindow((x, y, width, height) => {
      setOverlay({ x, y, width, height });
    });
  };

  // Only the in-window (keyboard) presentation needs this; the native popup
  // handles back itself.
  useHardwareBack(anchor.keyboardWasVisible, () => {
    if (path.length > 0) {
      setPath((current) => current.slice(0, -1));
    } else {
      close();
    }
    return true;
  });

  const parent = path[path.length - 1] ?? null;
  const levelActions = (parent?.subactions ?? props.actions).filter(
    (action) => !(action.attributes?.hidden ?? false),
  );

  const local =
    overlay === null
      ? null
      : {
          x: anchor.x - overlay.x,
          y: anchor.y - overlay.y,
          width: anchor.width,
          height: anchor.height,
        };
  const { left, width: menuWidth } =
    local === null || overlay === null
      ? { left: 0, width: desiredMenuWidth }
      : deriveMenuHorizontalPlacement({
          anchorX: local.x,
          anchorWidth: local.width,
          overlayWidth: overlay.width,
          desiredWidth: desiredMenuWidth,
          margin: SCREEN_MARGIN,
          hinge: windowHinge && { x: windowHinge.x - overlay.x, width: windowHinge.width },
        });
  const verticalPlacement =
    local === null || overlay === null
      ? null
      : deriveMenuVerticalPlacement({
          anchorY: local.y,
          anchorHeight: local.height,
          overlayHeight: overlay.height,
          // This in-window menu preserves keyboard focus; subtract the IME area so its items remain tappable.
          keyboardInset: keyboardVisible ? keyboardHeight : 0,
          gap: ANCHOR_GAP,
          margin: SCREEN_MARGIN,
          minHeight: 2 * menuItemHeight + 14 * scale,
        });

  const onPressItem = (action: MenuAction) => {
    if ((action.subactions?.length ?? 0) > 0) {
      setPath((current) => [...current, action]);
      return;
    }
    close();
    if (action.id !== undefined) {
      props.onPressAction?.({
        nativeEvent: { event: action.id },
      } as Parameters<NonNullable<MenuComponentProps["onPressAction"]>>[0]);
    }
  };

  return (
    <>
      {/* The native popup is hosted on the trigger, so Compose re-places it whenever the trigger
          moves, as a composer does when the keyboard rises or hides just after opening. */}
      {local === null || anchor.keyboardWasVisible ? null : (
        <MenuPopup
          renderLeadingAction={props.renderLeadingAction}
          // Compose aligns to the trigger's start if it fits; hinge-safe triggers keep menus on their side.
          anchor={{
            x: windowHinge ? left - local.x : 0,
            y: 0,
            width: windowHinge ? menuWidth : local.width,
            height: local.height,
          }}
          menuWidth={menuWidth}
          actions={levelActions}
          title={props.title}
          parent={parent}
          onPress={onPressItem}
          onBack={() => setPath((current) => current.slice(0, -1))}
          onClose={close}
        />
      )}
      <OverlayPortal>
        <View
          ref={overlayRef}
          collapsable={false}
          className="absolute inset-0"
          onLayout={measureOverlay}
        >
          <Pressable accessible={false} className="absolute inset-0" onPress={close} />
          {local === null || !anchor.keyboardWasVisible ? null : (
            <View
              // No entering animation: it freezes this frame before the Compose host reports its size.
              className="absolute overflow-hidden bg-card-alt shadow-md"
              style={{
                left,
                width: menuWidth,
                borderRadius: 4 * scale,
                ...verticalPlacement,
              }}
            >
              {/* Compose DropdownMenu takes focus; in-window editor menus preserve the keyboard. */}

              {/* The first item tap must act while the keyboard is open. */}
              <ScrollView
                contentContainerStyle={{ paddingVertical: 7 * scale }}
                bounces={false}
                keyboardShouldPersistTaps="always"
                showsVerticalScrollIndicator={false}
              >
                <MenuPopup
                  renderLeadingAction={props.renderLeadingAction}
                  inline
                  anchor={local}
                  menuWidth={menuWidth}
                  actions={levelActions}
                  title={props.title}
                  parent={parent}
                  onPress={onPressItem}
                  onBack={() => setPath((current) => current.slice(0, -1))}
                  onClose={close}
                />
              </ScrollView>
            </View>
          )}
        </View>
      </OverlayPortal>
    </>
  );
}
