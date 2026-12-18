/* Small line icons, drawn for this site on a 16 grid. */
type P = { size?: number };
const S = ({ size = 16, children }: P & { children: React.ReactNode }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
);
export const ArrowUpRight = (p: P) => <S {...p}><path d="M5 11l6-6M6 5h5v5" /></S>;
export const CheckIcon = (p: P) => <S {...p}><path d="M3 8.5l3.2 3L13 4.5" /></S>;
export const CloseIcon = (p: P) => <S {...p}><path d="M4 4l8 8M12 4l-8 8" /></S>;
export const CopyIcon = (p: P) => <S {...p}><rect x="5.5" y="5.5" width="8" height="8" rx="1" /><path d="M10.5 3H3.5a1 1 0 0 0-1 1v7" /></S>;
export const LogOutIcon = (p: P) => <S {...p}><path d="M6.5 13.5H3.5a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1h3M10.5 11l3-3-3-3M13.5 8H6" /></S>;
export const PlayIcon = (p: P) => <S {...p}><path d="M5 3.5l8 4.5-8 4.5z" /></S>;
export const RefreshIcon = (p: P) => <S {...p}><path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9M13.5 2.5v3h-3" /></S>;
export const WalletIcon = (p: P) => <S {...p}><rect x="2" y="4" width="12" height="9.5" rx="1" /><path d="M2 6.5h12M10.5 10h1" /></S>;
export const MenuIcon = (p: P) => <S {...p}><path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11" /></S>;
export const XIcon = (p: P) => (
  <svg width={p.size ?? 16} height={p.size ?? 16} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M18.2 2.3h3.3l-7.2 8.2 8.5 11.2h-6.7l-5.2-6.8-6 6.8H1.6l7.7-8.8L1.2 2.3H8l4.7 6.2zm-1.2 17.4h1.8L7.1 4.2H5.1z" />
  </svg>
);
export const GithubIcon = (p: P) => (
  <svg width={p.size ?? 16} height={p.size ?? 16} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.1.79-.25.79-.56v-2c-3.2.7-3.87-1.37-3.87-1.37-.52-1.33-1.28-1.68-1.28-1.68-1.04-.71.08-.7.08-.7 1.15.08 1.76 1.18 1.76 1.18 1.03 1.76 2.69 1.25 3.35.96.1-.75.4-1.25.73-1.54-2.55-.29-5.24-1.28-5.24-5.68 0-1.25.45-2.28 1.18-3.08-.12-.29-.51-1.46.11-3.04 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.62 1.58.23 2.75.11 3.04.74.8 1.18 1.83 1.18 3.08 0 4.41-2.69 5.39-5.25 5.67.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5z" />
  </svg>
);
export const ArrowDownRight = (p: P) => <S {...p}><path d="M5 5l6 6M11 6v5H6" /></S>;
export const ArrowDown = (p: P) => <S {...p}><path d="M8 3v10M4 9l4 4 4-4" /></S>;
export const ArrowRight = (p: P) => <S {...p}><path d="M3 8h10M9 4l4 4-4 4" /></S>;
export const SunIcon = (p: P) => <S {...p}><circle cx="8" cy="8" r="2.8" /><path d="M8 1.5v1.5M8 13v1.5M1.5 8H3M13 8h1.5M3.4 3.4l1 1M11.6 11.6l1 1M3.4 12.6l1-1M11.6 4.4l1-1" /></S>;
export const MoonIcon = (p: P) => <S {...p}><path d="M13 9.5A5.5 5.5 0 0 1 6.5 3a5.5 5.5 0 1 0 6.5 6.5z" /></S>;
export const MonitorIcon = (p: P) => <S {...p}><rect x="2" y="3" width="12" height="8" rx="1" /><path d="M6 14h4M8 11v3" /></S>;
export const EyeIcon = (p: P) => <S {...p}><path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z" /><circle cx="8" cy="8" r="2" /></S>;
export const LockIcon = (p: P) => <S {...p}><rect x="3" y="7" width="10" height="7" rx="1" /><path d="M5 7V5a3 3 0 0 1 6 0v2" /></S>;
export const GlobeIcon = (p: P) => <S {...p}><circle cx="8" cy="8" r="6" /><path d="M2 8h12M8 2c2 2.2 2 9.8 0 12M8 2c-2 2.2-2 9.8 0 12" /></S>;
export const PlusIcon = (p: P) => <S {...p}><path d="M8 3v10M3 8h10" /></S>;
export const KeyIcon = (p: P) => <S {...p}><circle cx="5" cy="10.5" r="2.5" /><path d="M7 8.5l6-6M11 4.5l1.5 1.5M9.5 6l1.2 1.2" /></S>;
export const ServerIcon = (p: P) => <S {...p}><rect x="2.5" y="2.5" width="11" height="4.5" rx="1" /><rect x="2.5" y="9" width="11" height="4.5" rx="1" /><path d="M5 4.75h.01M5 11.25h.01" /></S>;
export const DeviceIcon = (p: P) => <S {...p}><rect x="4.5" y="1.5" width="7" height="13" rx="1.5" /><path d="M7.5 12.5h1" /></S>;
export const ScanIcon = (p: P) => <S {...p}><path d="M2 5V3a1 1 0 0 1 1-1h2M11 2h2a1 1 0 0 1 1 1v2M14 11v2a1 1 0 0 1-1 1h-2M5 14H3a1 1 0 0 1-1-1v-2M4.5 8h7" /></S>;
export const SendIcon = (p: P) => <S {...p}><path d="M14 2L7 9M14 2l-4.5 12-2.5-5-5-2.5z" /></S>;
export const UsersIcon = (p: P) => <S {...p}><circle cx="6" cy="5.5" r="2.5" /><path d="M1.5 13.5c.6-2.3 2.3-3.5 4.5-3.5s3.9 1.2 4.5 3.5M11 3.2a2.4 2.4 0 0 1 0 4.6M12.5 10.3c1 .5 1.7 1.6 2 3.2" /></S>;
export const GiftIcon = (p: P) => <S {...p}><rect x="2" y="6" width="12" height="3" rx=".5" /><path d="M3 9v5h10V9M8 6v8M8 6S6.5 2.5 4.8 3.4C3.4 4.2 5 6 8 6zM8 6s1.5-3.5 3.2-2.6C12.6 4.2 11 6 8 6z" /></S>;
export const CodeIcon = (p: P) => <S {...p}><path d="M5.5 4.5L2 8l3.5 3.5M10.5 4.5L14 8l-3.5 3.5" /></S>;
export const ReceiptIcon = (p: P) => <S {...p}><path d="M3.5 1.5h9v13l-2-1.2-2.5 1.2-2.5-1.2-2 1.2z" /><path d="M6 5h4M6 8h4" /></S>;
export const ExternalIcon = (p: P) => <S {...p}><path d="M9.5 2.5h4v4M13.5 2.5L8 8M11.5 9.5v3a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h3" /></S>;
export const BoltIcon = (p: P) => (
  <svg width={p.size ?? 16} height={p.size ?? 16} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
    <path d="M9.2 1L3 9.2h4.1L6.4 15 13 6.6H8.8z" />
  </svg>
);
export const ListIcon = (p: P) => <S {...p}><path d="M5.5 4h8M5.5 8h8M5.5 12h8M2.5 4h.01M2.5 8h.01M2.5 12h.01" /></S>;
export const QueueIcon = (p: P) => <S {...p}><rect x="2" y="2.5" width="12" height="3.5" rx="1" /><rect x="2" y="7.5" width="12" height="3" rx="1" /><path d="M3 13.5h10" /></S>;
export const PenIcon = (p: P) => <S {...p}><path d="M10.5 2.5l3 3-8 8H2.5v-3z" /></S>;
export const FlaskIcon = (p: P) => <S {...p}><path d="M6 2h4M6.5 2v4L2.8 12.4a1 1 0 0 0 .9 1.6h8.6a1 1 0 0 0 .9-1.6L9.5 6V2" /></S>;
export const ClockIcon = (p: P) => <S {...p}><circle cx="8" cy="8" r="6" /><path d="M8 4.5V8l2.5 1.5" /></S>;
export const ShieldIcon = (p: P) => <S {...p}><path d="M8 1.8l5 2v4c0 3.2-2.2 5.4-5 6.4-2.8-1-5-3.2-5-6.4v-4z" /><path d="M5.8 8l1.6 1.6L10.4 6.6" /></S>;
export const SearchIcon = (p: P) => <S {...p}><circle cx="7" cy="7" r="4.5" /><path d="M10.5 10.5l3 3" /></S>;
export const InfoIcon = (p: P) => <S {...p}><circle cx="8" cy="8" r="6" /><path d="M8 7.2v3.6M8 5.2v.1" /></S>;
export const AlertIcon = (p: P) => <S {...p}><circle cx="8" cy="8" r="6" /><path d="M8 4.8v3.8M8 10.9v.1" /></S>;
export const OkIcon = (p: P) => <S {...p}><circle cx="8" cy="8" r="6" /><path d="M5.5 8.2l1.8 1.8 3.3-3.6" /></S>;
export const DashIcon = (p: P) => <S {...p}><circle cx="8" cy="8" r="6" /><path d="M5.5 8h5" /></S>;
export const BlocksIcon = (p: P) => <S {...p}><rect x="2" y="2.5" width="5" height="5" rx="1" /><rect x="9" y="2.5" width="5" height="5" rx="1" /><rect x="2" y="9.5" width="5" height="5" rx="1" /><rect x="9" y="9.5" width="5" height="5" rx="1" /></S>;
export const EthIcon = (p: P) => <S {...p}><path d="M8 1.5L3.5 8.2 8 10.8l4.5-2.6zM3.5 9.4L8 14.5l4.5-5.1L8 12z" /></S>;
