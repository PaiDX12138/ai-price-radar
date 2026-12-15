import { Suspense } from "react";
import { connection } from "next/server";
import { ApiReference } from "@/components/api-docs/reference";

export const metadata = {
  title: "接口文档",
  description: "AI Price Radar 开放接口、参数说明、请求示例和在线调试。",
};
export default function ApiPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-[var(--apr-content-max)] p-6 text-sm text-muted-foreground">
          正在加载接口文档…
        </div>
      }
    >
      <Reference />
    </Suspense>
  );
}
async function Reference() {
  await connection();
  return <ApiReference />;
}
