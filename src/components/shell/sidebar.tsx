"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Avatar } from "@/components/badges";
import { can, ROLE_LABEL, type Permission, type Role } from "@/lib/auth/roles";

export interface NavUser {
  name: string;
  role: Role;
}
import {
  Building2,
  CalendarDays,
  ChevronsLeft,
  ChevronsRight,
  FileText,
  LayoutDashboard,
  UserCog,
  MessageCircle,
  Menu,
  Radio,
  Search,
  SearchCheck,
  Upload,
  Megaphone,
  Users,
  X,
  type LucideIcon,
} from "lucide-react";

interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Other paths that light this item up. */
  also?: RegExp;
  /** Shown only to roles with this permission. */
  needs?: Permission;
}

const GROUPS: { label: string | null; items: NavItem[] }[] = [
  {
    label: null,
    items: [
      { href: "/", label: "Dashboard", icon: LayoutDashboard, also: /^\/board/ },
      { href: "/leads", label: "Leads", icon: Users },
      { href: "/visits", label: "Site Visits", icon: CalendarDays },
      { href: "/projects", label: "Projects", icon: Building2 },
    ],
  },
  {
    label: "Tools",
    items: [
      { href: "/match", label: "Match Finder", icon: SearchCheck },
      { href: "/import", label: "Import", icon: Upload, needs: "leads.import" },
      { href: "/campaigns", label: "Campaigns", icon: Megaphone, needs: "campaigns" },
    ],
  },
  { label: "Insights", items: [{ href: "/channels", label: "Channels", icon: Radio, needs: "insights" }] },
  {
    label: "Settings",
    items: [
      { href: "/team", label: "Team", icon: UserCog, needs: "team" },
      { href: "/templates", label: "Templates", icon: FileText, needs: "settings.view" },
      { href: "/whatsapp", label: "WhatsApp", icon: MessageCircle, needs: "settings.view" },
    ],
  },
];

function isActive(path: string, item: NavItem) {
  if (item.also?.test(path)) return true;
  return item.href === "/" ? path === "/" : path === item.href || path.startsWith(`${item.href}/`);
}

function NavList({ collapsed, onNavigate, role }: { collapsed: boolean; onNavigate?: () => void; role: Role }) {
  const path = usePathname();
  const groups = GROUPS.map((g) => ({ ...g, items: g.items.filter((i) => !i.needs || can(role, i.needs)) })).filter((g) => g.items.length);
  return (
    <nav aria-label="Main" className="flex flex-col gap-0.5">
      {groups.map((g, i) => (
        <div key={g.label ?? i} className="flex flex-col gap-0.5">
          {g.label &&
            (collapsed ? (
              <div className="mx-3 my-3 h-px bg-white/10" />
            ) : (
              <div className="px-3 pt-5 pb-1.5 text-[10.5px] font-semibold tracking-[0.12em] text-navy-fg/50 uppercase">{g.label}</div>
            ))}
          {g.items.map((item) => {
            const active = isActive(path, item);
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={onNavigate}
                title={collapsed ? item.label : undefined}
                aria-current={active ? "page" : undefined}
                className={`group relative flex items-center gap-3 rounded-lg px-3 py-[7px] text-[13.5px] font-medium transition ${
                  active ? "bg-white/[0.09] text-white" : "text-navy-fg hover:bg-white/5 hover:text-white"
                } ${collapsed ? "justify-center px-0" : ""}`}
              >
                {active && <span className="absolute top-2 bottom-2 -left-3 w-[3px] rounded-r-full bg-gold" />}
                <Icon className="size-[17px] flex-none" strokeWidth={1.75} />
                {!collapsed && <span>{item.label}</span>}
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}

function Brand({ collapsed }: { collapsed: boolean }) {
  return (
    <Link href="/" aria-label="RealtyNiti home" className={`flex items-baseline gap-0.5 px-2.5 font-serif text-white ${collapsed ? "justify-center px-0 text-[26px]" : "text-[26px]"}`}>
      {collapsed ? "R" : "RealtyNiti"}
      <span className="inline-block size-1.5 rounded-full bg-gold" />
    </Link>
  );
}

/** Search lives in the rail, so every screen can jump to a lead by name or phone. */
function RailSearch() {
  return (
    <form action="/leads" role="search" className="relative mt-5">
      <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-navy-fg/60" />
      <label htmlFor="rail-search" className="sr-only">
        Search leads
      </label>
      <input
        id="rail-search"
        name="q"
        type="search"
        placeholder="Search leads"
        className="h-9 w-full rounded-lg border border-white/10 bg-white/[0.06] pr-2 pl-8 text-[13px] text-white outline-none placeholder:text-navy-fg/60 focus:border-gold/60"
      />
      <input type="hidden" name="view" value="all" />
    </form>
  );
}

/** Who is signed in, linking to their account (password, alerts, sign out). */
function Me({ user, collapsed, onNavigate }: { user: NavUser; collapsed: boolean; onNavigate?: () => void }) {
  const path = usePathname();
  return (
    <Link
      href="/account"
      onClick={onNavigate}
      title={collapsed ? `${user.name} (${ROLE_LABEL[user.role]})` : undefined}
      aria-current={path === "/account" ? "page" : undefined}
      className={`mt-3 flex items-center gap-2.5 rounded-lg px-2 py-2 text-left hover:bg-white/5 ${path === "/account" ? "bg-white/[0.09]" : ""} ${collapsed ? "justify-center px-0" : ""}`}
    >
      <Avatar name={user.name} size="sm" />
      {!collapsed && (
        <span className="min-w-0">
          <span className="block truncate text-[13px] font-medium text-white">{user.name}</span>
          <span className="block text-[11.5px] text-navy-fg/70">{ROLE_LABEL[user.role]} · My account</span>
        </span>
      )}
    </Link>
  );
}

/** Desktop: a navy rail that collapses to icons and remembers it. */
export function Sidebar({ initialCollapsed, user }: { initialCollapsed: boolean; user: NavUser }) {
  const [collapsed, setCollapsed] = useState(initialCollapsed);
  function toggle() {
    const next = !collapsed;
    setCollapsed(next);
    document.cookie = `rn_nav=${next ? "collapsed" : "open"}; path=/; max-age=31536000; samesite=lax`;
  }

  return (
    <>
      <aside
        className={`sticky top-0 hidden h-dvh flex-none flex-col bg-navy px-3 py-5 transition-[width] duration-150 lg:flex ${
          collapsed ? "w-[72px]" : "w-[232px]"
        }`}
      >
        <Brand collapsed={collapsed} />
        {!collapsed && <RailSearch />}
        <div className="mt-4 flex-1 overflow-y-auto">
          <NavList collapsed={collapsed} role={user.role} />
        </div>
        <Me user={user} collapsed={collapsed} />
        <button
          type="button"
          onClick={toggle}
          className={`mt-3 flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-navy-fg/70 hover:bg-white/5 hover:text-white ${
            collapsed ? "justify-center px-0" : ""
          }`}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        >
          {collapsed ? <ChevronsRight className="size-4" /> : <ChevronsLeft className="size-4" />}
          {!collapsed && "Collapse"}
        </button>
      </aside>

    </>
  );
}

/** Phones and tablets: a menu button that opens the same navigation as a drawer. */
export function MobileNav({ user }: { user: NavUser }) {
  const [open, setOpen] = useState(false);
  const path = usePathname();
  useEffect(() => setOpen(false), [path]);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="grid size-9 place-items-center rounded-lg border border-line bg-surface text-ink lg:hidden"
        aria-label="Open menu"
      >
        <Menu className="size-[18px]" />
      </button>
      {open && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <div className="absolute inset-0 bg-navy/40" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 flex w-[260px] flex-col bg-navy px-3 py-5 shadow-lift">
            <div className="flex items-center justify-between">
              <Brand collapsed={false} />
              <button type="button" onClick={() => setOpen(false)} className="rounded-lg p-2 text-navy-fg hover:bg-white/5" aria-label="Close menu">
                <X className="size-[18px]" />
              </button>
            </div>
            <RailSearch />
            <div className="mt-4 flex-1 overflow-y-auto">
              <NavList collapsed={false} onNavigate={() => setOpen(false)} role={user.role} />
            </div>
            <Me user={user} collapsed={false} onNavigate={() => setOpen(false)} />
          </aside>
        </div>
      )}
    </>
  );
}
