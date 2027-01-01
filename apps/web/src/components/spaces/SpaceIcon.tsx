import type { SpaceIconId } from "@t3tools/client-runtime/state/spaces";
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

const ICONS: Record<SpaceIconId, LucideIcon> = {
  star: StarIcon,
  briefcase: BriefcaseIcon,
  home: HouseIcon,
  gamepad: Gamepad2Icon,
  "git-branch": GitBranchIcon,
  rocket: RocketIcon,
  flask: FlaskConicalIcon,
  palette: PaletteIcon,
  book: BookOpenIcon,
  "graduation-cap": GraduationCapIcon,
  server: ServerIcon,
  smartphone: SmartphoneIcon,
  music: MusicIcon,
  plane: PlaneIcon,
  heart: HeartIcon,
  layers: LayersIcon,
};

export function SpaceIcon({
  icon,
  className,
}: {
  readonly icon: SpaceIconId;
  readonly className?: string | undefined;
}) {
  const Icon = ICONS[icon];
  return <Icon aria-hidden className={className} />;
}
