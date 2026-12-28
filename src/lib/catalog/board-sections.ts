import type { PlatformId, PlatformTabId, Product } from "./types";

// Navigation only. A product belongs to one shelf, independent of price,
// stock or the (cross-cutting) delivery type shown on its card.
type Shelf = [id: string, label: string, slugs: string[]];
const shelves: Record<PlatformId, Shelf[]> = {
  chatgpt: [
    ["plus", "Plus 系列", ["chatgpt-plus", "chatgpt-plus-recharge", "chatgpt-plus-flex-recharge", "chatgpt-plus-shared"]],
    ["pro", "Pro 系列", ["chatgpt-pro-5x", "chatgpt-pro-5x-account", "chatgpt-pro-20x", "chatgpt-pro-20x-account",
      "chatgpt-pro-500", "chatgpt-pro-500-account", "chatgpt-pro-shared", "chatgpt-pro-limited"]],
    ["basic", "基础账号与 Go", ["chatgpt-free-account", "chatgpt-qualification", "chatgpt-go", "chatgpt-go-account"]],
    ["team", "团队与其他订阅", ["chatgpt-team", "chatgpt-unspecified"]],
    ["codex", "Codex 与服务", ["chatgpt-quota-recharge", "chatgpt-codex-service", "chatgpt-mirror"]],
  ],
  claude: [
    ["personal", "个人账号与 Pro", ["claude-account", "claude-pro-account", "claude-pro-month", "claude-kyc"]],
    ["max", "Max 系列", ["claude-max-5x", "claude-max-5x-account", "claude-max-20x", "claude-max-20x-account"]],
    ["team", "团队与共享", ["claude-team-standard", "claude-team-premium", "claude-shared", "claude-remote"]],
    ["services", "中转与其他服务", ["claude-mirror", "claude-service", "claude-unspecified"]],
  ],
  cursor: [
    ["plans", "订阅代充", ["cursor-plus", "cursor-pro", "cursor-pro-plus", "cursor-ultra"]],
    ["accounts", "会员成品号", ["cursor-plus-account", "cursor-pro-account", "cursor-pro-plus-account", "cursor-ultra-account"]],
    ["tools", "普号、积分与服务", ["cursor-free-account", "cursor-credits", "cursor-service", "cursor-unspecified"]],
  ],
  grok: [
    ["plans", "Grok 订阅代充", ["grok-plus", "grok-premium", "grok-super", "grok-ultra"]],
    ["accounts", "Grok 会员成品号", ["grok-plus-account", "grok-premium-account", "grok-super-account", "grok-ultra-account"]],
    ["premium", "X 会员与共享套餐", ["x-twitter-premium", "x-twitter-premium-plus", "grok-bundle", "grok-shared"]],
    ["tools", "普号与其他服务", ["grok-account", "grok-mirror", "grok-service", "grok-unspecified"]],
  ],
  kiro: [
    ["plans", "Pro 与 Power", ["kiro-pro", "kiro-pro-plus", "kiro-pro-max", "kiro-power"]],
    ["credits", "积分成品号", ["kiro-credits-1000", "kiro-credits-2000", "kiro-credits-5000", "kiro-credits-10000"]],
    ["accounts", "普号与学生订阅", ["kiro-free-account", "kiro-student", "kiro-other-account"]],
    ["services", "额度与服务", ["kiro-quota-recharge", "kiro-mirror", "kiro-service"]],
  ],
  gemini: [
    ["pro", "Pro 系列", ["gemini-month-account", "gemini-year", "gemini-recharge", "gemini-other-account"]],
    ["ultra", "Ultra 系列", ["gemini-ultra-5x", "gemini-ultra-5x-account", "gemini-ultra-20x", "gemini-ultra-20x-account"]],
    ["plus", "基础账号与 Plus", ["gemini-free-account", "gemini-plus-account", "gemini-plus", "gemini-family"]],
    ["tools", "积分、兑换与服务", ["gemini-flow", "gemini-links", "gemini-mirror", "gemini-service"]],
    ["mixed", "未分档订阅", ["gemini-pro", "gemini-ultra", "gemini-unspecified"]],
  ],
  email: [
    ["mail", "常用邮箱", ["gmail-account", "outlook-account", "icloud-email"]],
    ["special", "教育、收码与其他邮箱", ["education-email", "email-code", "email-account"]],
  ],
  sms: [
    ["ai", "AI 平台接码", ["sms-openai", "sms-claude", "sms-google", "sms-cursor"]],
    ["social", "社交与支付接码", ["sms-meta", "sms-instagram", "sms-paypal"]],
    ["verify", "通用接码与认证", ["sms-generic", "verification-pack", "sms-kyc"]],
  ],
  other: [
    ["creative", "AI 工具与创作", ["perplexity-account", "suno-account", "muse-ai-account", "muse-ai-invite", "dreamina-account", "dreamina-credits"]],
    ["social", "社交与通讯", ["telegram-account", "telegram-premium", "telegram-stars", "x-twitter-account"]],
    ["accounts", "工具账号与学习", ["apple-id-account", "github-account", "duolingo-super", "bulk-accounts"]],
    ["more", "卡券与其他商品", ["virtual-card", "gift-card", "multi-model-mirror", "other-product"]],
  ],
};

export type BoardSection = {
  id: string;
  label: string;
  platform: PlatformId;
  items: { slug: string; name: string }[];
};

export function boardSections(products: Product[], active: PlatformTabId): BoardSection[] {
  const result: BoardSection[] = [];
  for (const platform of Object.keys(shelves) as PlatformId[]) {
    if (active !== "all" && active !== platform) continue;
    const rest = new Map(products.filter(p => p.platform === platform).map(p => [p.slug, p.name]));
    const append = ([id, label, slugs]: Shelf) => {
      const items = slugs.flatMap(slug => {
        const name = rest.get(slug);
        if (name === undefined) return [];
        rest.delete(slug);
        return [{ slug, name }];
      });
      if (items.length) result.push({ id: platform + "-" + id, label, platform, items });
    };
    shelves[platform].forEach(append);
    // Older snapshots and newly added SKUs must remain reachable.
    append(["more-products", "其他分类", [...rest.keys()]]);
  }
  return result;
}

export function sectionPages<T extends { slug: string }>(
  sections: BoardSection[], rows: T[], pinned: Set<string>, limit: number,
) {
  if (!Number.isInteger(limit) || limit < 1) throw new RangeError("Invalid page size");
  const bySlug = new Map(rows.map(row => [row.slug, row]));
  const groups = sections.flatMap(section => {
    const items = section.items.map(({ slug }) => bySlug.get(slug)).filter((row): row is T => !!row);
    if (!items.length) return [];
    items.sort((a, b) => Number(pinned.has(b.slug)) - Number(pinned.has(a.slug)));
    return [{ ...section, items, pinned: pinned.has(items[0].slug) }];
  });
  groups.sort((a, b) => Number(b.pinned) - Number(a.pinned));
  // Pack whole sections first; never split a normal series across two pages.
  const pages: (typeof groups)[] = [[]];
  let used = 0;
  for (const group of groups) {
    for (let i = 0; i < group.items.length; i += limit) {
      const items = group.items.slice(i, i + limit);
      if (used + items.length > limit) {
        pages.push([]);
        used = 0;
      }
      pages[pages.length - 1].push({ ...group, items });
      used += items.length;
    }
  }
  return pages;
}

// One row per platform on the unfiltered landing page. Interleave families
// instead of filling every slot with variations of the same subscription.
export function boardOverview(sections: BoardSection[], pinned: Set<string>) {
  const platforms = [...new Set(sections.map(s => s.platform))];
  return platforms.map(platform => {
    const families = sections.filter(s => s.platform === platform);
    const ranked = families.flatMap(s => s.items.map((item, index) => ({ item, index })));
    ranked.sort((a, b) => Number(pinned.has(b.item.slug)) - Number(pinned.has(a.item.slug)) || a.index - b.index);
    return {
      platform, id: platform, label: "", total: ranked.length,
      items: ranked.slice(0, 4).map(r => r.item),
    };
  });
}
