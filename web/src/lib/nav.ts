import {
  CalendarRange, Eye, ChartPie, BarChart3,
  CreditCard,
  Gift,
  Landmark,
  LayoutDashboard,
  ReceiptText,
  Settings,
  Trophy,
  Wallet,
  type LucideIcon,
} from "lucide-react";

type NavItem = { label: string; to: string; icon: LucideIcon };

export const sidebarNav: NavItem[] = [
  { label: "Dashboard", to: "/", icon: LayoutDashboard },
  { label: "Transactions", to: "/transactions", icon: ReceiptText },
  { label: "Accounts", to: "/accounts", icon: Landmark },
  { label: "Watchlist", to: "/watchlist", icon: Eye },
  { label: "Spending plan", to: "/spending-plan", icon: CalendarRange },
  { label: "Investments", to: "/wealth", icon: ChartPie },
  { label: "Budgets", to: "/budgets", icon: Wallet },
  { label: "Churning", to: "/churning", icon: CreditCard },
  { label: "Rewards", to: "/rewards", icon: Gift },
  { label: "Discretionary", to: "/discretionary", icon: Trophy },
  { label: "Reports", to: "/reports", icon: BarChart3 },
  { label: "Settings", to: "/settings", icon: Settings },
];

/** Active-route matching: exact for "/" and "/spending-plan", prefix for
 *  section roots so /accounts/:id highlights Accounts. Pathname only. */
export function isNavActive(pathname: string, to: string): boolean {
  if (to === "/") return pathname === "/";
  return pathname === to || pathname.startsWith(`${to}/`);
}
