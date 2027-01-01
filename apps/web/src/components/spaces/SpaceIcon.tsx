import type { SpaceIconId } from "@t3tools/client-runtime/state/spaces";
import { msg, type Msg } from "gt-react";
import {
  BookOpenIcon,
  BriefcaseIcon,
  FlaskConicalIcon,
  Gamepad2Icon,
  GitBranchIcon,
  GraduationCapIcon,
  HeartIcon,
  HouseIcon,
  LayersIcon,
  type LucideIcon,
  MusicIcon,
  PaletteIcon,
  PlaneIcon,
  RocketIcon,
  ServerIcon,
  SmartphoneIcon,
  StarIcon,
} from "lucide-react";

export const SPACE_ICONS: Record<
  SpaceIconId,
  { readonly label: string | Msg; readonly Icon: LucideIcon }
> = {
  star: { label: msg({ context: "icon name" })`Star`, Icon: StarIcon },
  briefcase: { label: msg({ context: "icon name" })`Briefcase`, Icon: BriefcaseIcon },
  home: { label: msg({ context: "icon name" })`House`, Icon: HouseIcon },
  gamepad: { label: msg({ context: "icon name" })`Gamepad`, Icon: Gamepad2Icon },
  "git-branch": { label: msg({ context: "icon name" })`Branch`, Icon: GitBranchIcon },
  rocket: { label: msg({ context: "icon name" })`Rocket`, Icon: RocketIcon },
  flask: { label: msg({ context: "icon name" })`Flask`, Icon: FlaskConicalIcon },
  palette: { label: msg({ context: "icon name" })`Palette`, Icon: PaletteIcon },
  book: { label: msg({ context: "icon name" })`Book`, Icon: BookOpenIcon },
  "graduation-cap": {
    label: msg({ context: "icon name" })`Graduation cap`,
    Icon: GraduationCapIcon,
  },
  server: { label: msg({ context: "icon name" })`Server`, Icon: ServerIcon },
  smartphone: { label: msg({ context: "icon name" })`Phone`, Icon: SmartphoneIcon },
  music: { label: msg({ context: "icon name" })`Music`, Icon: MusicIcon },
  plane: { label: msg({ context: "icon name" })`Plane`, Icon: PlaneIcon },
  heart: { label: msg({ context: "icon name" })`Heart`, Icon: HeartIcon },
  layers: { label: msg({ context: "icon name" })`Layers`, Icon: LayersIcon },
};

export function SpaceIcon({
  icon,
  className,
}: {
  readonly icon: SpaceIconId;
  readonly className?: string | undefined;
}) {
  const { Icon } = SPACE_ICONS[icon];
  return <Icon aria-hidden className={className} />;
}
