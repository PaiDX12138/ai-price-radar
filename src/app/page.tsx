import { Suspense } from "react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { StudioHero } from "@/components/home/studio-hero";
import { SiteSponsors } from "@/components/layout/site-sponsors";
import { BRAND_NAME_EN, BRAND_NAME_ZH } from "@/lib/brand";

export const metadata: Metadata = {
  title: { absolute: `AI ${BRAND_NAME_ZH} · ${BRAND_NAME_EN}` },
  description: "对比 AI 订阅在不同地区的官方价格，查卡网报价、库存和质保，按模型比较 API 中转费用。",
};

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default function Home({ searchParams }: Props) {
  return (
    <Suspense fallback={<div className="min-h-[55svh]" />}>
      <Overview searchParams={searchParams} />
    </Suspense>
  );
}

async function Overview({ searchParams }: Props) {
  await connection();
  const params = await searchParams;
  // Keep previously shared catalog searches, including repeated exclusions.
  if (["platform", "page", "q", "exclude", "type"].some(key => params[key] !== undefined)) {
    const query = new URLSearchParams();
    for (const [key, values] of Object.entries(params)) {
      if (values !== undefined) for (const value of [values].flat()) query.append(key, value);
    }
    redirect(`/channels?${query}`);
  }

  return (
    <div className="overflow-clip">
      <StudioHero />
      <div className="mx-auto max-w-[var(--apr-content-max)] px-3 pb-6 sm:px-4 sm:pb-10 lg:px-6">
        <SiteSponsors />
      </div>
    </div>
  );
}
