import { ExternalLink } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { OtpPlatformLogo } from "@/components/otp/otp-platform-logo";
import { formatCny } from "@/lib/catalog/format";
import { cn } from "@/lib/utils";

type OtpPlatformRow = {
  typeId: string;
  platformId: string;
  platformName: string;
  platformUrl: string;
  priceText: string | null;
  cnyPrice: number | null;
  status: "in_stock" | "low_stock" | "out_of_stock" | "unsupported";
  priceNote: string | null;
  sourceUrl: string | null;
};

const STATUS_LABEL: Record<OtpPlatformRow["status"], string> = {
  in_stock: "有货",
  low_stock: "紧张",
  out_of_stock: "缺货",
  unsupported: "未覆盖",
};

type EmailPlatformTableProps = {
  rows: OtpPlatformRow[];
  lowestPlatformId?: string | null;
};

export function EmailPlatformTable({
  rows,
  lowestPlatformId,
}: EmailPlatformTableProps) {
  if (rows.length === 0) {
    return (
      <p className="py-10 text-center text-sm text-muted-foreground">
        暂无平台报价
      </p>
    );
  }

  return (
    <div className="overflow-x-auto rounded-xl border border-border/80 bg-card">
      <table className="w-full max-sm:block sm:min-w-[36rem] border-collapse text-sm">
        <thead className="max-sm:sr-only">
          <tr className="border-b border-border/80 bg-muted/40 text-left text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
            <th className="px-3 py-2.5 font-medium">平台</th>
            <th className="px-3 py-2.5 font-medium">USD</th>
            <th className="px-3 py-2.5 font-medium">≈ CNY</th>
            <th className="px-3 py-2.5 font-medium">状态</th>
            <th className="px-3 py-2.5 font-medium">说明</th>
          </tr>
        </thead>
        <tbody className="max-sm:block">
          {rows.map((row) => {
            const isLowest =
              lowestPlatformId &&
              row.platformId === lowestPlatformId &&
              row.cnyPrice != null;
            return (
              <tr
                key={`${row.platformId}-${row.typeId}-${row.status}`}
                className={cn(
                  "border-b border-border/60 last:border-0",
                  "max-sm:grid max-sm:grid-cols-[minmax(0,1fr)_auto] max-sm:items-center max-sm:gap-2 max-sm:p-3 max-sm:[&>td]:p-0",
                  isLowest && "bg-[var(--apr-ink-soft)]/60",
                )}
              >
                <td className="px-3 py-2.5 max-sm:flex max-sm:min-w-0 max-sm:items-center">
                  <a
                    href={row.sourceUrl || row.platformUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-w-0 max-w-full items-center gap-1.5 font-medium text-foreground underline-offset-2 hover:underline"
                  >
                    <OtpPlatformLogo
                      platformId={row.platformId}
                      name={row.platformName}
                      size={14}
                    />
                    <span className="truncate">{row.platformName}</span>
                    <ExternalLink className="size-3 shrink-0 opacity-50" aria-hidden />
                  </a>
                  {isLowest ? (
                    <Badge variant="secondary" className="ml-2 align-middle text-[10px]">
                      最低
                    </Badge>
                  ) : null}
                </td>
                <td className="px-3 py-2.5 font-mono tabular-nums text-muted-foreground">
                  <span className="mr-1 text-xs sm:hidden">USD</span>
                  {row.priceText ?? "—"}
                </td>
                <td
                  className={cn(
                    "px-3 py-2.5 font-mono font-semibold tabular-nums max-sm:text-right",
                    row.cnyPrice != null ? "text-[var(--apr-ink)]" : "text-muted-foreground/50",
                  )}
                >
                  <span className="mr-1 text-xs sm:hidden">≈ CNY</span>
                  {row.cnyPrice != null ? formatCny(row.cnyPrice) : "—"}
                </td>
                <td className="px-3 py-2.5 max-sm:col-start-2 max-sm:row-start-1 max-sm:text-right">
                  <StatusPill status={row.status} />
                </td>
                <td className={cn("max-w-[18rem] px-3 py-2.5 text-xs text-muted-foreground max-sm:col-span-full max-sm:max-w-none max-sm:wrap-anywhere", !row.priceNote && "max-sm:hidden")}>
                  <span className="sm:line-clamp-2" data-tooltip={row.priceNote ?? undefined}>
                    {row.priceNote ?? "—"}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function StatusPill({ status }: { status: OtpPlatformRow["status"] }) {
  const tone =
    status === "in_stock"
      ? "bg-emerald-100 text-emerald-800 ring-emerald-200/80 dark:bg-emerald-400/15 dark:text-emerald-300"
      : status === "low_stock"
        ? "bg-amber-100 text-amber-900 ring-amber-200/80 dark:bg-amber-400/15 dark:text-amber-300"
        : status === "unsupported"
          ? "bg-muted text-muted-foreground ring-border"
          : "bg-rose-100 text-rose-800 ring-rose-200/80 dark:bg-rose-400/15 dark:text-rose-300";

  return (
    <span
      className={cn(
        "inline-flex h-5 items-center rounded-md px-1.5 text-[11px] font-medium ring-1",
        tone,
      )}
    >
      {STATUS_LABEL[status]}
    </span>
  );
}
