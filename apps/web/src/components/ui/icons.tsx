import type { SVGProps } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Bell,
  Calendar,
  Camera,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Clock,
  Copy,
  CloudOff,
  Droplet,
  ExternalLink,
  Eye,
  EyeOff,
  FolderOpen,
  Grid3X3,
  Home,
  Image as ImageIcon,
  Info,
  KeyRound,
  Languages,
  Leaf,
  List,
  LockKeyhole,
  LogOut,
  Mail,
  Minus,
  Monitor,
  Moon,
  MoreHorizontal,
  NotebookPen,
  Pencil,
  Plus,
  RefreshCw,
  ScanLine,
  Settings,
  Shield,
  ShieldCheck,
  ShoppingBasket,
  Sprout,
  Sun,
  Trash2,
  UserPlus,
  X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

/**
 * Ponica UI icon set — [Lucide](https://lucide.dev/icons) wrapped once here so
 * the whole app shares one glyph language (a single family across the app) and
 * swapping the library stays a one-file change. Icons are decorative:
 * `aria-hidden` is always set, labels live on the owning control.
 *
 * Brand mark, crop glyphs (CropIcon) and hydroponic method glyphs (MethodIcon)
 * are identity drawings, not UI icons, and intentionally stay hand-drawn.
 */

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, "children"> {
  size?: number;
}

function adapt(Component: LucideIcon) {
  function AdaptedIcon({ size = 20, ...rest }: IconProps) {
    return <Component size={size} aria-hidden="true" focusable="false" {...rest} />;
  }
  AdaptedIcon.displayName = "Icon";
  return AdaptedIcon;
}

/* Navigation + chrome */
export const IconHome = adapt(Home);
export const IconSystems = adapt(FolderOpen);
export const IconPlant = adapt(Sprout);
export const IconSettings = adapt(Settings);
export const IconBell = adapt(Bell);
export const IconPlus = adapt(Plus);

/* Direction + disclosure */
export const IconArrowLeft = adapt(ArrowLeft);
export const IconArrowRight = adapt(ArrowRight);
export const IconChevronLeft = adapt(ChevronLeft);
export const IconChevronRight = adapt(ChevronRight);
export const IconChevronDown = adapt(ChevronDown);
export const IconExternalLink = adapt(ExternalLink);

/* Status + feedback */
export const IconClose = adapt(X);
export const IconMinus = adapt(Minus);
export const IconCheck = adapt(Check);
export const IconCheckCircle = adapt(CircleCheck);
export const IconAlertTriangle = adapt(AlertTriangle);
export const IconAlertCircle = adapt(AlertCircle);
export const IconInfo = adapt(Info);

/* Domain */
export const IconLeaf = adapt(Leaf);
export const IconSprout = adapt(Sprout);
export const IconSeedling = adapt(Sprout);
export const IconDroplet = adapt(Droplet);
export const IconScan = adapt(ScanLine);
export const IconCamera = adapt(Camera);
export const IconPhoto = adapt(ImageIcon);
export const IconHarvest = adapt(ShoppingBasket);
export const IconNote = adapt(NotebookPen);
export const IconGrid = adapt(Grid3X3);
export const IconCalendar = adapt(Calendar);
export const IconClock = adapt(Clock);

/* Actions + settings */
export const IconMore = adapt(MoreHorizontal);
export const IconTrash = adapt(Trash2);
export const IconEdit = adapt(Pencil);
export const IconSun = adapt(Sun);
export const IconMoon = adapt(Moon);
export const IconMonitor = adapt(Monitor);
export const IconCloudOff = adapt(CloudOff);
export const IconRefresh = adapt(RefreshCw);
export const IconCopy = adapt(Copy);
export const IconLogout = adapt(LogOut);
export const IconList = adapt(List);
export const IconShield = adapt(Shield);
export const IconKey = adapt(KeyRound);

/* Auth (login / owner account) */
export const IconMail = adapt(Mail);
export const IconLock = adapt(LockKeyhole);
export const IconEye = adapt(Eye);
export const IconEyeOff = adapt(EyeOff);
export const IconUserPlus = adapt(UserPlus);
export const IconShieldCheck = adapt(ShieldCheck);
export const IconLanguage = adapt(Languages);

/** Inline spinner used inside buttons/notes (CSS-animated; not a Lucide glyph). */
export function IconSpinner(props: IconProps) {
  return <span className="spinner" aria-hidden="true" data-size={props.size} />;
}

/* --------------------------------------------------------------------------
   Backwards-compatible aliases. The pre-migration icon set exposed these names
   (Tabler glyph names in a few call sites); they resolve to the same Lucide
   glyph so no import has to change.
   -------------------------------------------------------------------------- */
export const IconX = IconClose;
export const IconDots = IconMore;
export const IconBasket = IconHarvest;
export const IconNotebook = IconNote;
export const IconDeviceLaptop = IconMonitor;
export const IconGridDots = IconGrid;
export const IconLayoutGrid = IconSystems;
export const IconCircleCheck = IconCheckCircle;
