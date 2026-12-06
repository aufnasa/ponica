import type { SVGProps } from "react";
import {
  IconAlertCircle as TablerAlertCircle,
  IconAlertTriangle as TablerAlertTriangle,
  IconArrowLeft as TablerArrowLeft,
  IconArrowRight as TablerArrowRight,
  IconBasket as TablerBasket,
  IconBell as TablerBell,
  IconCalendar as TablerCalendar,
  IconCamera as TablerCamera,
  IconCheck as TablerCheck,
  IconChevronDown as TablerChevronDown,
  IconChevronLeft as TablerChevronLeft,
  IconChevronRight as TablerChevronRight,
  IconCircleCheck as TablerCircleCheck,
  IconClock as TablerClock,
  IconCloudOff as TablerCloudOff,
  IconDeviceLaptop as TablerDeviceLaptop,
  IconDots as TablerDots,
  IconDroplet as TablerDroplet,
  IconEdit as TablerEdit,
  IconExternalLink as TablerExternalLink,
  IconEye as TablerEye,
  IconEyeOff as TablerEyeOff,
  IconGridDots as TablerGridDots,
  IconHome as TablerHome,
  IconInfoCircle as TablerInfoCircle,
  IconKey as TablerKey,
  IconLanguage as TablerLanguage,
  IconLayoutGrid as TablerLayoutGrid,
  IconLeaf as TablerLeaf,
  IconList as TablerList,
  IconLock as TablerLock,
  IconLogout as TablerLogout,
  IconMail as TablerMail,
  IconMinus as TablerMinus,
  IconMoon as TablerMoon,
  IconNotebook as TablerNotebook,
  IconPhoto as TablerPhoto,
  IconPlant2 as TablerPlant2,
  IconPlus as TablerPlus,
  IconRefresh as TablerRefresh,
  IconScan as TablerScan,
  IconSeedling as TablerSeedling,
  IconSettings as TablerSettings,
  IconShield as TablerShield,
  IconShieldCheck as TablerShieldCheck,
  IconSun as TablerSun,
  IconTrash as TablerTrash,
  IconUserPlus as TablerUserPlus,
  IconX as TablerX,
} from "@tabler/icons-react";
import type { TablerIcon } from "@tabler/icons-react";

/**
 * Ponica UI icon set — [Tabler Icons](https://tabler.io/icons) wrapped once here so the
 * whole app shares one 20 px / 1.75 stroke / currentColor language (and so swapping the
 * icon library later is a one-file change). Icons are decorative: `aria-hidden` is always
 * set; labels live on the owning control.
 *
 * Brand mark, crop glyphs (CropIcon) and hydroponic method glyphs (MethodIcon) are identity
 * drawings, not UI icons, and intentionally stay hand-drawn.
 */

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, "children"> {
  size?: number;
}

/** Tabler ships at stroke 2; 1.75 matches the rest of the interface's line weight. */
const STROKE = 1.75;

function adapt(Component: TablerIcon) {
  function AdaptedIcon({ size = 20, ...rest }: IconProps) {
    return (
      <Component
        size={size}
        stroke={STROKE}
        aria-hidden="true"
        focusable="false"
        {...rest}
      />
    );
  }
  AdaptedIcon.displayName = "Icon";
  return AdaptedIcon;
}

/* Navigation + chrome */
export const IconHome = adapt(TablerHome);
export const IconSystems = adapt(TablerLayoutGrid);
export const IconPlant = adapt(TablerPlant2);
export const IconSettings = adapt(TablerSettings);
export const IconBell = adapt(TablerBell);
export const IconPlus = adapt(TablerPlus);

/* Direction + disclosure */
export const IconArrowLeft = adapt(TablerArrowLeft);
export const IconArrowRight = adapt(TablerArrowRight);
export const IconChevronLeft = adapt(TablerChevronLeft);
export const IconChevronRight = adapt(TablerChevronRight);
export const IconChevronDown = adapt(TablerChevronDown);
export const IconExternalLink = adapt(TablerExternalLink);

/* Status + feedback */
export const IconClose = adapt(TablerX);
export const IconMinus = adapt(TablerMinus);
export const IconCheck = adapt(TablerCheck);
export const IconCheckCircle = adapt(TablerCircleCheck);
export const IconAlertTriangle = adapt(TablerAlertTriangle);
export const IconAlertCircle = adapt(TablerAlertCircle);
export const IconInfo = adapt(TablerInfoCircle);

/* Domain */
export const IconLeaf = adapt(TablerLeaf);
export const IconSprout = adapt(TablerSeedling);
export const IconSeedling = adapt(TablerSeedling);
export const IconDroplet = adapt(TablerDroplet);
export const IconScan = adapt(TablerScan);
export const IconCamera = adapt(TablerCamera);
export const IconPhoto = adapt(TablerPhoto);
export const IconHarvest = adapt(TablerBasket);
export const IconNote = adapt(TablerNotebook);
export const IconGrid = adapt(TablerGridDots);
export const IconCalendar = adapt(TablerCalendar);
export const IconClock = adapt(TablerClock);

/* Actions + settings */
export const IconMore = adapt(TablerDots);
export const IconTrash = adapt(TablerTrash);
export const IconEdit = adapt(TablerEdit);
export const IconSun = adapt(TablerSun);
export const IconMoon = adapt(TablerMoon);
export const IconMonitor = adapt(TablerDeviceLaptop);
export const IconCloudOff = adapt(TablerCloudOff);
export const IconRefresh = adapt(TablerRefresh);
export const IconLogout = adapt(TablerLogout);
export const IconList = adapt(TablerList);
export const IconShield = adapt(TablerShield);
export const IconKey = adapt(TablerKey);

/* Auth (login / owner account) */
export const IconMail = adapt(TablerMail);
export const IconLock = adapt(TablerLock);
export const IconEye = adapt(TablerEye);
export const IconEyeOff = adapt(TablerEyeOff);
export const IconUserPlus = adapt(TablerUserPlus);
export const IconShieldCheck = adapt(TablerShieldCheck);
export const IconLanguage = adapt(TablerLanguage);

/** Inline spinner used inside buttons/notes (CSS-animated; not a Tabler glyph). */
export function IconSpinner(props: IconProps) {
  return <span className="spinner" aria-hidden="true" data-size={props.size} />;
}
