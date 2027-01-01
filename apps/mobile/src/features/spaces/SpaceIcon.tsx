import { SPACE_ICONS, type Space } from "@t3tools/client-runtime/state/spaces";
import { groupIconSvg } from "@t3tools/client-runtime/thread-group-editor";
import { SvgXml } from "react-native-svg";

/** A Space's icon in its color. */
export function SpaceIcon({
  icon,
  color,
  size,
}: Pick<Space, "icon" | "color"> & { readonly size: number }) {
  return (
    <SvgXml
      xml={groupIconSvg({ kind: "lucide", name: SPACE_ICONS[icon].lucide, color })}
      width={size}
      height={size}
    />
  );
}
