import type { Component } from 'svelte';
import type { LucideProps } from '@lucide/svelte';
import Activity from '@lucide/svelte/icons/activity';
import Archive from '@lucide/svelte/icons/archive';
import ArrowDown from '@lucide/svelte/icons/arrow-down';
import ArrowLeft from '@lucide/svelte/icons/arrow-left';
import ArrowRight from '@lucide/svelte/icons/arrow-right';
import ArrowUp from '@lucide/svelte/icons/arrow-up';
import Bot from '@lucide/svelte/icons/bot';
import ChartPie from '@lucide/svelte/icons/chart-pie';
import Coins from '@lucide/svelte/icons/coins';
import Files from '@lucide/svelte/icons/files';
import Layers from '@lucide/svelte/icons/layers';
import LayoutTemplate from '@lucide/svelte/icons/layout-template';
import Wallet from '@lucide/svelte/icons/wallet';
import ArrowUpDown from '@lucide/svelte/icons/arrow-up-down';
import CalendarCheck from '@lucide/svelte/icons/calendar-check';
import BookOpen from '@lucide/svelte/icons/book-open';
import Calendar from '@lucide/svelte/icons/calendar';
import CalendarClock from '@lucide/svelte/icons/calendar-clock';
import ChartColumn from '@lucide/svelte/icons/chart-column';
import Check from '@lucide/svelte/icons/check';
import ClipboardCheck from '@lucide/svelte/icons/clipboard-check';
import Cog from '@lucide/svelte/icons/cog';
import GraduationCap from '@lucide/svelte/icons/graduation-cap';
import ListChecks from '@lucide/svelte/icons/list-checks';
import Scale from '@lucide/svelte/icons/scale';
import Sigma from '@lucide/svelte/icons/sigma';
import Trophy from '@lucide/svelte/icons/trophy';
import Clock from '@lucide/svelte/icons/clock';
import Flag from '@lucide/svelte/icons/flag';
import ChevronDown from '@lucide/svelte/icons/chevron-down';
import ChevronLeft from '@lucide/svelte/icons/chevron-left';
import ChevronRight from '@lucide/svelte/icons/chevron-right';
import ChevronUp from '@lucide/svelte/icons/chevron-up';
import CircleCheck from '@lucide/svelte/icons/circle-check';
import Copy from '@lucide/svelte/icons/copy';
import Download from '@lucide/svelte/icons/download';
import ExternalLink from '@lucide/svelte/icons/external-link';
import FileText from '@lucide/svelte/icons/file-text';
import FingerprintPattern from '@lucide/svelte/icons/fingerprint-pattern';
import Gamepad2 from '@lucide/svelte/icons/gamepad-2';
import House from '@lucide/svelte/icons/house';
import Gauge from '@lucide/svelte/icons/gauge';
import Inbox from '@lucide/svelte/icons/inbox';
import Info from '@lucide/svelte/icons/info';
import KeyRound from '@lucide/svelte/icons/key-round';
import Lightbulb from '@lucide/svelte/icons/lightbulb';
import Languages from '@lucide/svelte/icons/languages';
import ListIcon from '@lucide/svelte/icons/list';
import LoaderCircle from '@lucide/svelte/icons/loader-circle';
import LogIn from '@lucide/svelte/icons/log-in';
import LogOut from '@lucide/svelte/icons/log-out';
import Mail from '@lucide/svelte/icons/mail';
import MapIcon from '@lucide/svelte/icons/map';
import Maximize from '@lucide/svelte/icons/maximize';
import MessageCircle from '@lucide/svelte/icons/message-circle';
import Minus from '@lucide/svelte/icons/minus';
import Monitor from '@lucide/svelte/icons/monitor';
import Moon from '@lucide/svelte/icons/moon';
import OctagonExclamationPoint from '@lucide/svelte/icons/octagon-exclamation-point';
import Pencil from '@lucide/svelte/icons/pencil';
import Plus from '@lucide/svelte/icons/plus';
import Quote from '@lucide/svelte/icons/quote';
import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
import Route from '@lucide/svelte/icons/route';
import ScrollText from '@lucide/svelte/icons/scroll-text';
import Search from '@lucide/svelte/icons/search';
import Send from '@lucide/svelte/icons/send';
import Shuffle from '@lucide/svelte/icons/shuffle';
import Settings from '@lucide/svelte/icons/settings';
import ShieldCheck from '@lucide/svelte/icons/shield-check';
import Smartphone from '@lucide/svelte/icons/smartphone';
import Sun from '@lucide/svelte/icons/sun';
import Target from '@lucide/svelte/icons/target';
import SunMoon from '@lucide/svelte/icons/sun-moon';
import Trash from '@lucide/svelte/icons/trash';
import TriangleExclamationPoint from '@lucide/svelte/icons/triangle-exclamation-point';
import Upload from '@lucide/svelte/icons/upload';
import Camera from '@lucide/svelte/icons/camera';
import User from '@lucide/svelte/icons/user';
import Users from '@lucide/svelte/icons/users';
import X from '@lucide/svelte/icons/x';

/**
 * The icons of the interface, by what they mean and not by what they look
 * like. A screen asks for `error`, never for an octagon, so that a different
 * set or a different drawing is a change in this file only. This and Icon.svelte
 * are the only files that import the icon package.
 *
 * Verdict and game icons are not here: they are drawn separately on purpose,
 * so that a reward and a verdict never look alike (09, "Two layers").
 */
export const icons = {
	// Things a person has or does
	passkey: FingerprintPattern,
	key: KeyRound,
	mail: Mail,
	session: Monitor,
	device: Smartphone,
	user: User,
	users: Users,
	invitation: Send,
	audit: ScrollText,
	settings: Settings,
	home: House,
	course: BookOpen,
	file: FileText,
	calendar: Calendar,
	shield: ShieldCheck,
	language: Languages,
	theme: SunMoon,
	'theme-system': Monitor,
	'theme-light': Sun,
	'theme-dark': Moon,
	today: CalendarCheck,
	game: Gamepad2,
	clock: Clock,
	practice: Target,
	hint: Lightbulb,
	tutor: MessageCircle,
	quote: Quote,
	send: Send,

	// The admin area
	provider: Bot,
	slots: Layers,
	budget: Wallet,
	usage: Coins,
	jobs: ListChecks,

	// Progress: the three numbers, the forecast and the views of the skills
	delayed: CalendarClock,
	variants: Shuffle,
	calibration: Gauge,
	forecast: ChartColumn,
	'view-path': Route,
	'view-list': ListIcon,
	'view-map': MapIcon,

	// The parts of a course
	review: ClipboardCheck,
	exam: GraduationCap,
	board: Trophy,
	statistics: Activity,
	files: Files,
	processing: Cog,
	tasks: ListChecks,
	weights: Scale,
	templates: LayoutTemplate,
	coverage: ChartPie,
	statements: Sigma,

	// Messages. The four kinds of Alert.
	info: Info,
	success: CircleCheck,
	warning: TriangleExclamationPoint,
	error: OctagonExclamationPoint,

	// Actions
	plus: Plus,
	edit: Pencil,
	trash: Trash,
	copy: Copy,
	search: Search,
	refresh: RotateCcw,
	'sign-in': LogIn,
	'sign-out': LogOut,
	external: ExternalLink,
	close: X,
	archive: Archive,
	upload: Upload,
	camera: Camera,
	download: Download,
	flag: Flag,

	// Parts of controls
	check: Check,
	'chevron-up': ChevronUp,
	'chevron-down': ChevronDown,
	'chevron-left': ChevronLeft,
	'chevron-right': ChevronRight,
	'arrow-left': ArrowLeft,
	'arrow-right': ArrowRight,
	sort: ArrowUpDown,
	'sort-ascending': ArrowUp,
	'sort-descending': ArrowDown,
	loading: LoaderCircle,
	empty: Inbox,
	minus: Minus,
	fit: Maximize
} satisfies Record<string, Component<LucideProps>>;

export type IconName = keyof typeof icons;

export const iconNames = Object.keys(icons) as IconName[];
