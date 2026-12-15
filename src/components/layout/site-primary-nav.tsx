"use client";

import { usePathname, useRouter } from "next/navigation";
import { ChartColumn, CircleDollarSign, House, Waypoints } from "lucide-react";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { clearCatalogScroll } from "@/lib/catalog/nav-state";
import { cn } from "@/lib/utils";

const NAV = [
  {
    id: "home",
    label: "首页",
    href: "/",
    icon: House,
  },
  {
    id: "catalog",
    label: "卡网行情",
    href: "/channels",
    icon: ChartColumn,
  },
  {
    id: "official",
    label: "官网定价",
    href: "/official",
    icon: CircleDollarSign,
  },
  {
    id: "transit",
    label: "中转站点",
    href: "/api-transit",
    icon: Waypoints,
  },
] as const;

type NavId = (typeof NAV)[number]["id"];

/** 文档等非板块页：保持受控且无选中项，避免 value 变 undefined 触发 Base UI 报错 */
const NAV_NONE = "none" as const;

function resolveNavValue(pathname: string): NavId | typeof NAV_NONE {
  if (pathname === "/") return "home";
  if (pathname.startsWith("/api-transit")) return "transit";
  if (pathname.startsWith("/official")) return "official";
  if (
    pathname.startsWith("/channels") ||
    pathname.startsWith("/products")
  ) {
    return "catalog";
  }
  return NAV_NONE;
}

/**
 * 顶栏板块切换 — shadcn Tabs `line`（底栏指示，非胶囊底）。
 * 水平居中；选中态黑色字 + 黑色底边。
 */
export function SitePrimaryNav({ className }: { className?: string }) {
  const pathname = usePathname() || "/";
  const router = useRouter();
  const value = resolveNavValue(pathname);
  const navigateHome = (href: (typeof NAV)[number]["href"]) => {
    // A section heading always opens its unfiltered home, not a saved detail return position.
    clearCatalogScroll();
    router.push(href, { scroll: true });
    if (window.location.pathname === href && !window.location.search && !window.location.hash) {
      // An identical URL is a router no-op; still honour the explicit home click.
      window.scrollTo({ top: 0, left: 0, behavior: "instant" });
    }
  };

  return (
    <Tabs
      value={value}
      onValueChange={(next) => {
        if (next === NAV_NONE) return;
        const item = NAV.find((n) => n.id === next);
        if (item) navigateHome(item.href);
      }}
      className={cn("gap-0", className)}
    >
      <TabsList
        variant="line"
        aria-label="板块"
        className={cn(
          "h-12 gap-0.5 rounded-none bg-transparent p-0",
          "group-data-[orientation=horizontal]/tabs:h-12",
        )}
      >
        {NAV.map((item) => {
          const Icon = item.icon;
          return (
            <TabsTrigger
              key={item.id}
              value={item.id}
              onClick={() => {
                // Tabs only emits onValueChange for a different value.
                if (item.id === value) navigateHome(item.href);
              }}
              className={cn(
                "h-12 gap-1.5 rounded-none border-0 px-0.5 min-[390px]:px-1 min-[460px]:px-1.5 sm:px-2 lg:px-3",
                "text-xs leading-none tracking-tight min-[420px]:text-[13px]",
                "font-medium text-muted-foreground",
                "hover:text-foreground",
                "focus-visible:border-transparent focus-visible:outline-none focus-visible:ring-0 focus-visible:bg-accent/60",
                "data-active:bg-transparent data-active:font-semibold data-active:text-foreground data-active:shadow-none",
                "dark:data-active:bg-transparent dark:data-active:text-foreground",
                "group-data-[orientation=horizontal]/tabs:after:inset-x-1 sm:group-data-[orientation=horizontal]/tabs:after:inset-x-3 group-data-[orientation=horizontal]/tabs:after:bottom-0 group-data-[orientation=horizontal]/tabs:after:h-0.5",
                "after:rounded-full after:bg-foreground after:opacity-0",
                "group-data-[variant=line]/tabs-list:data-active:after:opacity-100",
                "[&_svg]:size-3.5 [&_svg]:opacity-70",
                "data-active:[&_svg]:opacity-100",
              )}
            >
              <Icon aria-hidden strokeWidth={2} className="hidden lg:block" />
              {item.label}
            </TabsTrigger>
          );
        })}
      </TabsList>
    </Tabs>
  );
}
