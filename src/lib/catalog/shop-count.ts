import { resolve } from "node:path";
import { countShops } from "../../../collectors/shops-db.mjs";

/** 统计全站收录档案，不随是否营业、库存状态、搜索或用户屏蔽而变化。 */
export function getIndexedShopCount(): number | null {
  // Webpack can embed the build host's import.meta.url. Resolve against the
  // running web process, like the catalog and preferences databases.
  const path = resolve(process.cwd(), process.env.SHOPS_DB_PATH?.trim() || "data/shops.sqlite");
  try {
    return countShops(path);
  } catch (error) {
    console.warn("[shop-count] 店铺库读取失败", (error as NodeJS.ErrnoException)?.code);
    return null;
  }
}
