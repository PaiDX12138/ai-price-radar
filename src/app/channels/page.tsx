import { connection } from "next/server";
import type { Metadata } from "next";
import { Suspense } from "react";
import { CatalogBoard } from "@/components/catalog/catalog-board";
import { CatalogLoading } from "@/components/catalog/catalog-loading";

export const metadata: Metadata = {
  title: "卡网行情",
};

type PageProps = {
  searchParams: Promise<{ platform?: string; page?: string; type?: string; section?: string; product?: string; q?: string; exclude?: string | string[] }>;
};

export default function ChannelsPage({ searchParams }: PageProps) {
  return (
    <Suspense fallback={<CatalogLoading />}>
      <ChannelsBoard searchParams={searchParams} />
    </Suspense>
  );
}

async function ChannelsBoard({ searchParams }: PageProps) {
  await connection();
  const params = await searchParams;
  return (
    <CatalogBoard
      platformParam={params.platform}
      pageParam={params.page}
      typeParam={params.type}
      sectionParam={params.section}
      productParam={params.product}
      qParam={params.q}
      excludeParam={params.exclude}
      basePath="/channels"
    />
  );
}
