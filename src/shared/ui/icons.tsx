import { forwardRef, type ComponentType } from "react";
import type { IconProps } from "@solar-icons/react/lib/types";
import { HeartIcon as HeartBoldDuotone } from "@solar-icons/react/bold-duotone/heart";
import { HeartIcon as HeartLinear } from "@solar-icons/react/linear/heart";
import { StarIcon as StarBoldDuotone } from "@solar-icons/react/bold-duotone/star";
import { StarIcon as StarLinear } from "@solar-icons/react/linear/star";
import { BookmarkIcon as BookmarkBoldDuotone } from "@solar-icons/react/bold-duotone/bookmark";
import { BookmarkIcon as BookmarkLinear } from "@solar-icons/react/linear/bookmark";
import { RepeatIcon as RepeatLinear } from "@solar-icons/react/linear/repeat";
import { LinkMinimalisticIcon as LinkMinimalisticLinear } from "@solar-icons/react/linear/link-minimalistic";
import { FlagIcon as FlagLinear } from "@solar-icons/react/linear/flag";
import { ForbiddenIcon as ForbiddenLinear } from "@solar-icons/react/linear/forbidden";
import { AddIcon as AddLinear } from "@solar-icons/react/linear/add";
import { MinusIcon as MinusLinear } from "@solar-icons/react/linear/minus";
import { CloseIcon as CloseLinear } from "@solar-icons/react/linear/close";
import { CheckIcon as CheckLinear } from "@solar-icons/react/linear/check";
import { CheckReadIcon as CheckReadLinear } from "@solar-icons/react/linear/check-read";
import { ArrowLeftIcon as ArrowLeftLinear } from "@solar-icons/react/linear/arrow-left";
import { ArrowDownIcon as ArrowDownLinear } from "@solar-icons/react/linear/arrow-down";
import { ArrowRightUpIcon as ArrowRightUpLinear } from "@solar-icons/react/linear/arrow-right-up";
import { SortVerticalIcon as SortVerticalLinear } from "@solar-icons/react/linear/sort-vertical";
import { AltArrowDownIcon as AltArrowDownLinear } from "@solar-icons/react/linear/alt-arrow-down";
import { AltArrowLeftIcon as AltArrowLeftLinear } from "@solar-icons/react/linear/alt-arrow-left";
import { AltArrowRightIcon as AltArrowRightLinear } from "@solar-icons/react/linear/alt-arrow-right";
import { AltArrowUpIcon as AltArrowUpLinear } from "@solar-icons/react/linear/alt-arrow-up";
import { DownloadMinimalisticIcon as DownloadLinear } from "@solar-icons/react/linear/download-minimalistic";
import { UploadMinimalisticIcon as UploadLinear } from "@solar-icons/react/linear/upload-minimalistic";
import { RestartIcon as RestartLinear } from "@solar-icons/react/linear/restart";
import { RefreshIcon as RefreshLinear } from "@solar-icons/react/linear/refresh";
import { UndoLeftRoundIcon as UndoLeftRoundLinear } from "@solar-icons/react/linear/undo-left-round";
import { UndoRightRoundIcon as UndoRightRoundLinear } from "@solar-icons/react/linear/undo-right-round";
import { ReplyIcon as ReplyLinear } from "@solar-icons/react/linear/reply";
import { PowerIcon as PowerLinear } from "@solar-icons/react/linear/power";
import { ToggleLeftIcon as ToggleLeftLinear } from "@solar-icons/react/linear/toggle-left";
import { ToggleRightIcon as ToggleRightLinear } from "@solar-icons/react/linear/toggle-right";
import { UnlinkIcon as UnlinkLinear } from "@solar-icons/react/linear/unlink";
import { WiFiOffIcon as WiFiOffLinear } from "@solar-icons/react/linear/wi-fi-off";
import { PaperclipIcon as PaperclipLinear } from "@solar-icons/react/linear/paperclip";
import { StopIcon as StopLinear } from "@solar-icons/react/linear/stop";
import { ListUnorderedIcon as ListUnorderedLinear } from "@solar-icons/react/linear/list-unordered";
import { Rows4Icon as Rows4Linear } from "@solar-icons/react/linear/rows-4";
import { Grid2x2Icon as Grid2x2Linear } from "@solar-icons/react/linear/grid-2x2";
import { Widget3Icon as Widget3Linear } from "@solar-icons/react/linear/widget-3";

export type AppIcon = ComponentType<IconProps>;

const FILL_UTILITY_RE = /\bfill-(?!none\b)[^\s]+/g;

function makeToggleableSolarIcon(
  BoldDuotone: ComponentType<IconProps>,
  Linear: ComponentType<IconProps>
) {
  return forwardRef<SVGSVGElement, IconProps>(function ToggleableSolarIcon(
    { className, strokeWidth = 1.85, ...props },
    ref
  ) {
    const isFilled = Boolean(className && /\bfill-(?!none\b)/.test(className));
    const cleanClassName = className
      ? className.replace(FILL_UTILITY_RE, "").replace(/\s+/g, " ").trim()
      : undefined;

    if (isFilled) {
      return <BoldDuotone ref={ref} className={cleanClassName} {...props} />;
    }
    return (
      <Linear
        ref={ref}
        className={cleanClassName}
        strokeWidth={strokeWidth}
        {...props}
      />
    );
  });
}

function makeBoldStrokeSolarIcon(
  Linear: ComponentType<IconProps>,
  defaultStrokeWidth = 2.15
) {
  return forwardRef<SVGSVGElement, IconProps>(function BoldStrokeSolarIcon(
    { strokeWidth = defaultStrokeWidth, ...props },
    ref
  ) {
    return <Linear ref={ref} strokeWidth={strokeWidth} {...props} />;
  });
}

// Toggleable filled/outline favorites, likes & bookmarks
export const Heart = makeToggleableSolarIcon(HeartBoldDuotone, HeartLinear);
export const Star = makeToggleableSolarIcon(StarBoldDuotone, StarLinear);
export const Bookmark = makeToggleableSolarIcon(
  BookmarkBoldDuotone,
  BookmarkLinear
);
export const Repeat = makeBoldStrokeSolarIcon(RepeatLinear, 1.95);
export const Link2 = makeBoldStrokeSolarIcon(LinkMinimalisticLinear, 1.95);
export const Flag = makeBoldStrokeSolarIcon(FlagLinear, 1.95);
export const Ban = makeBoldStrokeSolarIcon(ForbiddenLinear, 1.95);

// Crisp bold stroke glyphs (arrows, chevrons, plus/minus, close/check, line actions)
export const Plus = makeBoldStrokeSolarIcon(AddLinear, 2.25);
export const Minus = makeBoldStrokeSolarIcon(MinusLinear, 2.25);
export const X = makeBoldStrokeSolarIcon(CloseLinear, 2.2);
export const Check = makeBoldStrokeSolarIcon(CheckLinear, 2.3);
export const CheckCheck = makeBoldStrokeSolarIcon(CheckReadLinear, 2.1);
export const ArrowLeft = makeBoldStrokeSolarIcon(ArrowLeftLinear, 2.15);
export const ArrowDown = makeBoldStrokeSolarIcon(ArrowDownLinear, 2.15);
export const ArrowUpRight = makeBoldStrokeSolarIcon(ArrowRightUpLinear, 2.15);
export const ArrowDownUp = makeBoldStrokeSolarIcon(SortVerticalLinear, 2.05);
export const ChevronDown = makeBoldStrokeSolarIcon(AltArrowDownLinear, 2.2);
export const ChevronLeft = makeBoldStrokeSolarIcon(AltArrowLeftLinear, 2.2);
export const ChevronRight = makeBoldStrokeSolarIcon(AltArrowRightLinear, 2.2);
export const ChevronUp = makeBoldStrokeSolarIcon(AltArrowUpLinear, 2.2);
export const Download = makeBoldStrokeSolarIcon(DownloadLinear, 2.1);
export const Upload = makeBoldStrokeSolarIcon(UploadLinear, 2.1);
export const RefreshCw = makeBoldStrokeSolarIcon(RestartLinear, 2.1);
export const Loader2 = makeBoldStrokeSolarIcon(RefreshLinear, 2.1);
export const RotateCcw = makeBoldStrokeSolarIcon(UndoLeftRoundLinear, 2.1);
export const RotateCw = makeBoldStrokeSolarIcon(UndoRightRoundLinear, 2.1);
export const Reply = makeBoldStrokeSolarIcon(ReplyLinear, 2.1);
export const Power = makeBoldStrokeSolarIcon(PowerLinear, 2.1);
export const ToggleLeft = makeBoldStrokeSolarIcon(ToggleLeftLinear, 2.0);
export const ToggleRight = makeBoldStrokeSolarIcon(ToggleRightLinear, 2.0);
export const Link2Off = makeBoldStrokeSolarIcon(UnlinkLinear, 2.05);
export const WifiOff = makeBoldStrokeSolarIcon(WiFiOffLinear, 2.0);
export const Paperclip = makeBoldStrokeSolarIcon(PaperclipLinear, 2.0);
export const WindowMaximize = makeBoldStrokeSolarIcon(StopLinear, 2.0);
export const ViewList = makeBoldStrokeSolarIcon(ListUnorderedLinear, 1.95);
export const ViewCompact = makeBoldStrokeSolarIcon(Rows4Linear, 1.95);
export const ViewGrid = makeBoldStrokeSolarIcon(Grid2x2Linear, 1.95);
export const ViewHero = makeBoldStrokeSolarIcon(Widget3Linear, 1.95);

// Solar Bold Duotone solid / object icons
export { DangerCircleIcon as AlertCircle } from "@solar-icons/react/bold-duotone/danger-circle";
export { DangerTriangleIcon as AlertTriangle } from "@solar-icons/react/bold-duotone/danger-triangle";
export { ArchiveIcon as Archive } from "@solar-icons/react/bold-duotone/archive";
export { RoundArrowUpIcon as ArrowUpCircle } from "@solar-icons/react/bold-duotone/round-arrow-up";
export { BellIcon as Bell } from "@solar-icons/react/bold-duotone/bell";
export { BellOffIcon as BellOff } from "@solar-icons/react/bold-duotone/bell-off";
export { BoxIcon as Box } from "@solar-icons/react/bold-duotone/box";
export { CameraIcon as Camera } from "@solar-icons/react/bold-duotone/camera";
export { ClockCircleIcon as Clock } from "@solar-icons/react/bold-duotone/clock-circle";
export { CupHotIcon as Coffee } from "@solar-icons/react/bold-duotone/cup-hot";
export { CompassIcon as Compass } from "@solar-icons/react/bold-duotone/compass";
export { CopyIcon as Copy } from "@solar-icons/react/bold-duotone/copy";
export { CpuIcon as Cpu } from "@solar-icons/react/bold-duotone/cpu";
export { WaterdropsIcon as Droplets } from "@solar-icons/react/bold-duotone/waterdrops";
export { EraserIcon as Eraser } from "@solar-icons/react/bold-duotone/eraser";
export { SquareTopDownIcon as ExternalLink } from "@solar-icons/react/bold-duotone/square-top-down";
export { EyeIcon as Eye } from "@solar-icons/react/bold-duotone/eye";
export { EyeClosedIcon as EyeOff } from "@solar-icons/react/bold-duotone/eye-closed";
export { FeatherIcon as Feather } from "@solar-icons/react/bold-duotone/feather";
export { FeedIcon as Feed } from "@solar-icons/react/bold-duotone/feed";
export { ZipFileIcon as FileArchive } from "@solar-icons/react/bold-duotone/zip-file";
export { FileCodeIcon as FileCode2 } from "@solar-icons/react/bold-duotone/file-code";
export { DocumentTextIcon as FileText } from "@solar-icons/react/bold-duotone/document-text";
export { FireIcon as Flame } from "@solar-icons/react/bold-duotone/fire";
export { FolderCogIcon as FolderCog } from "@solar-icons/react/bold-duotone/folder-cog";
export { FolderOpenIcon as FolderOpen } from "@solar-icons/react/bold-duotone/folder-open";
export { ForwardRightIcon as Forward } from "@solar-icons/react/bold-duotone/forward-right";
export { GamepadIcon as Gamepad2 } from "@solar-icons/react/bold-duotone/gamepad";
export { GitBranchIcon as GitBranch } from "@solar-icons/react/bold-duotone/git-branch";
export { GlobalIcon as Globe } from "@solar-icons/react/bold-duotone/global";
export { Grid2x2Icon as Grid2x2 } from "@solar-icons/react/bold-duotone/grid-2x2";
export { Grid3x3Icon as Grid3x3 } from "@solar-icons/react/bold-duotone/grid-3x3";
export { ServerSquareIcon as HardDrive } from "@solar-icons/react/bold-duotone/server-square";
export { GalleryIcon as Image } from "@solar-icons/react/bold-duotone/gallery";
export { GalleryAddIcon as ImagePlus } from "@solar-icons/react/bold-duotone/gallery-add";
export { KeyMinimalistic2Icon as KeyRound } from "@solar-icons/react/bold-duotone/key-minimalistic-2";
export { KeyboardIcon as Keyboard } from "@solar-icons/react/bold-duotone/keyboard";
export { LayersIcon as Layers } from "@solar-icons/react/bold-duotone/layers";
export { LayersMinimalisticIcon as Layers2 } from "@solar-icons/react/bold-duotone/layers-minimalistic";
export { Widget4Icon as LayoutGrid } from "@solar-icons/react/bold-duotone/widget-4";
export { Book2Icon as Library } from "@solar-icons/react/bold-duotone/book-2";
export { FilterIcon as ListFilter } from "@solar-icons/react/bold-duotone/filter";
export { MaximizeSquare2Icon as Maximize2 } from "@solar-icons/react/bold-duotone/maximize-square-2";
export { ChatRoundDotsIcon as MessageCircle } from "@solar-icons/react/bold-duotone/chat-round-dots";
export { ChatSquareDotsIcon as MessageSquare } from "@solar-icons/react/bold-duotone/chat-square-dots";
export { MenuDotsIcon as MoreHorizontal } from "@solar-icons/react/bold/menu-dots";
export { MonitorIcon as Monitor } from "@solar-icons/react/bold-duotone/monitor";
export { MicrophoneIcon as Mic } from "@solar-icons/react/bold-duotone/microphone";
export { MoonIcon as Moon } from "@solar-icons/react/bold-duotone/moon";
export { MouseIcon as Mouse } from "@solar-icons/react/bold-duotone/mouse";
export { BoxIcon as Package } from "@solar-icons/react/bold-duotone/box";
export { Palette2Icon as Palette } from "@solar-icons/react/bold-duotone/palette-2";
export { PaintBrushIcon as PaintBrush } from "@solar-icons/react/bold-duotone/paint-brush";
export { PauseIcon as Pause } from "@solar-icons/react/bold/pause";
export { Pen2Icon as Pencil } from "@solar-icons/react/bold-duotone/pen-2";
export { PinIcon as Pin } from "@solar-icons/react/bold-duotone/pin";
export { PinOffIcon as PinOff } from "@solar-icons/react/bold-duotone/pin-off";
export { PipetteIcon as Pipette } from "@solar-icons/react/bold-duotone/pipette";
export { PlayIcon as Play } from "@solar-icons/react/bold/play";
export { JusticeScaleIcon as Scale } from "@solar-icons/react/bold-duotone/justice-scale";
export { NotesIcon as ScrollText } from "@solar-icons/react/bold-duotone/notes";
export { MagnifierIcon as Search } from "@solar-icons/react/bold-duotone/magnifier";
export { Plane2Icon as Send } from "@solar-icons/react/bold-duotone/plane-2";
export { Server2Icon as Server } from "@solar-icons/react/bold-duotone/server-2";
export { SettingsIcon as Settings } from "@solar-icons/react/bold-duotone/settings";
export { ShareIcon as Share2 } from "@solar-icons/react/bold-duotone/share";
export { ShieldMinimalisticIcon as Shield } from "@solar-icons/react/bold-duotone/shield-minimalistic";
export { ShieldWarningIcon as ShieldAlert } from "@solar-icons/react/bold-duotone/shield-warning";
export { ShieldCheckIcon as ShieldCheck } from "@solar-icons/react/bold-duotone/shield-check";
export { TShirtIcon as Shirt } from "@solar-icons/react/bold-duotone/t-shirt";
export { Tuning2Icon as SlidersHorizontal } from "@solar-icons/react/bold-duotone/tuning-2";
export { SoundwaveIcon as Soundwave } from "@solar-icons/react/linear/soundwave";
export { StarsMinimalisticIcon as Sparkles } from "@solar-icons/react/bold-duotone/stars-minimalistic";
export { StopIcon as Square } from "@solar-icons/react/bold/stop";
export { Sun2Icon as Sun } from "@solar-icons/react/bold-duotone/sun-2";
export { ShieldStarIcon as Swords } from "@solar-icons/react/bold-duotone/shield-star";
export { ProgrammingIcon as Terminal } from "@solar-icons/react/bold-duotone/programming";
export { TrashBinTrashIcon as Trash2 } from "@solar-icons/react/bold-duotone/trash-bin-trash";
export { UserRoundedIcon as User } from "@solar-icons/react/bold-duotone/user-rounded";
export { UserCheckRoundedIcon as UserCheck } from "@solar-icons/react/bold-duotone/user-check-rounded";
export { UserMinusRoundedIcon as UserMinus } from "@solar-icons/react/bold-duotone/user-minus-rounded";
export { UserPlusRoundedIcon as UserPlus } from "@solar-icons/react/bold-duotone/user-plus-rounded";
export { UserSearchIcon as UserSearch } from "@solar-icons/react/bold-duotone/user-search";
export { UsersGroupRoundedIcon as Users } from "@solar-icons/react/bold-duotone/users-group-rounded";
export { VideocameraIcon as Video } from "@solar-icons/react/bold-duotone/videocamera";
export { VolumeLoudIcon as Volume2 } from "@solar-icons/react/bold-duotone/volume-loud";
export { VolumeCrossIcon as VolumeX } from "@solar-icons/react/bold-duotone/volume-cross";
export { WrenchIcon as Wrench } from "@solar-icons/react/bold-duotone/wrench";
export { BoltIcon as Zap } from "@solar-icons/react/bold-duotone/bolt";

export const Smile = forwardRef<SVGSVGElement, IconProps>(function SmileIcon(
  { className, ...props },
  ref
) {
  return (
    <svg
      ref={ref}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      {...props}
    >
      <circle cx="12" cy="12" r="9.5" />
      <path d="M8.5 14.5c.9 1.3 2.1 2 3.5 2s2.6-.7 3.5-2" />
      <circle cx="9" cy="10" r="1" fill="currentColor" stroke="none" />
      <circle cx="15" cy="10" r="1" fill="currentColor" stroke="none" />
    </svg>
  );
});
