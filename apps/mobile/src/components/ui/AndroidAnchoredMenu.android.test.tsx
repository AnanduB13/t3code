import { act, useImperativeHandle, useLayoutEffect, type ReactNode, type Ref } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

const keyboard = vi.hoisted(() => ({ read: vi.fn(() => ({ isVisible: false, height: 0 })) }));
vi.mock("react-native-keyboard-controller", () => ({
  KeyboardController: { isVisible: () => false },
  useKeyboardState: keyboard.read,
}));
vi.mock("react-native", () => ({
  View: (props: { ref?: Ref<unknown>; onLayout?: () => void; children?: ReactNode }) => {
    useImperativeHandle(
      props.ref,
      () => ({
        measureInWindow: (read: (...values: number[]) => void) => read(0, 0, 320, 640),
      }),
      [],
    );
    useLayoutEffect(() => {
      props.onLayout?.();
    }, []);
    return <div>{props.children}</div>;
  },
  Pressable: (props: { onPress?: () => void; children?: ReactNode }) => (
    <button onClick={props.onPress}>{props.children}</button>
  ),
}));
vi.mock("../../lib/backHandler", () => ({ useHardwareBack: () => undefined }));
vi.mock("./useAndroidControlSizing", () => ({
  useAndroidControlSizing: () => ({ scale: 1, menuWidth: 240, menuItemHeight: 48 }),
}));
vi.mock("./OverlayPortal", () => ({
  OverlayPortal: (props: { children: ReactNode }) => props.children,
}));
vi.mock("./MenuPopup", () => ({
  MenuPopup: (props: {
    actions: { id: string; title: string }[];
    onPress: (item: { id: string }) => void;
  }) =>
    props.actions.map((action) => (
      <button key={action.id} onClick={() => props.onPress(action)}>
        {action.title}
      </button>
    )),
}));

import { AndroidAnchoredMenu } from "./AndroidAnchoredMenu.android";

it("keeps closed row menus off the keyboard subscription and delivers the opened row's selection", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };
  const choose = vi.fn();
  const buildActions = vi.fn((index: number) => [{ id: String(index), title: "Select" }]);
  act(() =>
    root.render(
      Array.from({ length: 30 }, (_, index) => (
        <AndroidAnchoredMenu key={index} actions={() => buildActions(index)} onPressAction={choose}>
          {(open) => <button onClick={open}>Row {index}</button>}
        </AndroidAnchoredMenu>
      )),
    ),
  );
  expect(buildActions).not.toHaveBeenCalled();
  expect(keyboard.read).not.toHaveBeenCalled();
  act(() => container.querySelectorAll("button")[12]!.click());
  const selection = Array.from(container.querySelectorAll("button")).find(
    (button) => button.textContent === "Select",
  );
  expect(selection).toBeDefined();
  expect(buildActions.mock.calls.every(([index]) => index === 12)).toBe(true);
  act(() => selection!.click());
  expect(choose).toHaveBeenCalledWith({ nativeEvent: { event: "12" } });
  expect(container.textContent).not.toContain("Select");
});
