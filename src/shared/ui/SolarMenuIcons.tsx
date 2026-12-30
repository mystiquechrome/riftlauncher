import type { IconProps } from "@solar-icons/react/lib/types";
import { BoxIcon as BoxBoldDuotone } from "@solar-icons/react/bold-duotone/box";
import { BoxIcon as BoxLinear } from "@solar-icons/react/linear/box";
import { GalleryIcon as GalleryBoldDuotone } from "@solar-icons/react/bold-duotone/gallery";
import { GalleryIcon as GalleryLinear } from "@solar-icons/react/linear/gallery";
import { Planet2Icon as Planet2BoldDuotone } from "@solar-icons/react/bold-duotone/planet-2";
import { Planet2Icon as Planet2Linear } from "@solar-icons/react/linear/planet-2";
import { StarsMinimalisticIcon as StarsBoldDuotone } from "@solar-icons/react/bold-duotone/stars-minimalistic";
import { StarsMinimalisticIcon as StarsLinear } from "@solar-icons/react/linear/stars-minimalistic";
import { GlobalIcon as GlobalBoldDuotone } from "@solar-icons/react/bold-duotone/global";
import { GlobalIcon as GlobalLinear } from "@solar-icons/react/linear/global";
import { Widget4Icon as Widget4BoldDuotone } from "@solar-icons/react/bold-duotone/widget-4";
import { Widget4Icon as Widget4Linear } from "@solar-icons/react/linear/widget-4";
import { TShirtIcon as TShirtBoldDuotone } from "@solar-icons/react/bold-duotone/t-shirt";
import { TShirtIcon as TShirtLinear } from "@solar-icons/react/linear/t-shirt";
import { CameraIcon as CameraBoldDuotone } from "@solar-icons/react/bold-duotone/camera";
import { CameraIcon as CameraLinear } from "@solar-icons/react/linear/camera";
import { UsersGroupRoundedIcon as UsersBoldDuotone } from "@solar-icons/react/bold-duotone/users-group-rounded";
import { UsersGroupRoundedIcon as UsersLinear } from "@solar-icons/react/linear/users-group-rounded";
import { FeedIcon as FeedBoldDuotone } from "@solar-icons/react/bold-duotone/feed";
import { FeedIcon as FeedLinear } from "@solar-icons/react/linear/feed";
import { SettingsIcon as SettingsBoldDuotone } from "@solar-icons/react/bold-duotone/settings";
import { SettingsIcon as SettingsLinear } from "@solar-icons/react/linear/settings";
import { UserRoundedIcon as UserBoldDuotone } from "@solar-icons/react/bold-duotone/user-rounded";
import { UserRoundedIcon as UserLinear } from "@solar-icons/react/linear/user-rounded";
import { FolderOpenIcon as FolderOpenBoldDuotone } from "@solar-icons/react/bold-duotone/folder-open";
import { FolderOpenIcon as FolderOpenLinear } from "@solar-icons/react/linear/folder-open";
import { UploadMinimalisticIcon as UploadBoldDuotone } from "@solar-icons/react/bold-duotone/upload-minimalistic";
import { UploadMinimalisticIcon as UploadLinear } from "@solar-icons/react/linear/upload-minimalistic";
import { ProgrammingIcon as ProgrammingBoldDuotone } from "@solar-icons/react/bold-duotone/programming";
import { ProgrammingIcon as ProgrammingLinear } from "@solar-icons/react/linear/programming";

export interface SolarMenuIconProps extends IconProps {
  /** Renders Solar BoldDuotone when active, or crisp Linear when inactive. */
  active?: boolean;
}

function makeDualSolarIcon(
  BoldDuotone: React.ComponentType<IconProps>,
  Linear: React.ComponentType<IconProps>
) {
  return function SolarDualIcon({
    active = false,
    strokeWidth = 1.85,
    ...props
  }: SolarMenuIconProps) {
    if (active) {
      return <BoldDuotone {...props} />;
    }
    return <Linear strokeWidth={strokeWidth} {...props} />;
  };
}

export const SolarCompanionIcon = makeDualSolarIcon(
  Planet2BoldDuotone,
  Planet2Linear
);
export const SolarModsIcon = makeDualSolarIcon(BoxBoldDuotone, BoxLinear);
export const SolarResourcePacksIcon = makeDualSolarIcon(
  GalleryBoldDuotone,
  GalleryLinear
);
export const SolarShadersIcon = makeDualSolarIcon(
  StarsBoldDuotone,
  StarsLinear
);
export const SolarWorldsIcon = makeDualSolarIcon(
  GlobalBoldDuotone,
  GlobalLinear
);

export const SolarInstancesIcon = makeDualSolarIcon(
  Widget4BoldDuotone,
  Widget4Linear
);
export const SolarSkinsIcon = makeDualSolarIcon(
  TShirtBoldDuotone,
  TShirtLinear
);
export const SolarScreenshotsIcon = makeDualSolarIcon(
  CameraBoldDuotone,
  CameraLinear
);
export const SolarPlayersIcon = makeDualSolarIcon(
  UsersBoldDuotone,
  UsersLinear
);
export const SolarFeedIcon = makeDualSolarIcon(FeedBoldDuotone, FeedLinear);
export const SolarSettingsIcon = makeDualSolarIcon(
  SettingsBoldDuotone,
  SettingsLinear
);
export const SolarUserIcon = makeDualSolarIcon(UserBoldDuotone, UserLinear);
export const SolarFolderOpenIcon = makeDualSolarIcon(
  FolderOpenBoldDuotone,
  FolderOpenLinear
);
export const SolarUploadIcon = makeDualSolarIcon(
  UploadBoldDuotone,
  UploadLinear
);
export const SolarTerminalIcon = makeDualSolarIcon(
  ProgrammingBoldDuotone,
  ProgrammingLinear
);
