import { NextResponse } from "next/server";
import { join } from "node:path";
import { getProduct } from "@/lib/catalog/queries";
import {
  fetchDetailPageTitle,
  friendlyHomepageFailure,
  normalizeShopUrl,
  probeShopUrl,
  upsertShopFromProbe,
  verifyDetailOfferAgainstType,
} from "../../../../../collectors/probe-shop-url.mjs";
import {
  appendShopProbeRun,
  findSuccessfulProbeByInputUrl,
  getShop,
  openShopsDb,
} from "../../../../../collectors/shops-db.mjs";

const DETAIL_VERIFY_KIND = "detail_verify";

type SubmitBody = {
  mode?: string;
  url?: string;
  productLine?: string;
  deliveryType?: string;
  productSlug?: string;
};

function json(data: Record<string, unknown>, status = 200) {
  return NextResponse.json(data, { status });
}

export async function POST(req: Request) {
  let body: SubmitBody;
  try {
    body = (await req.json()) as SubmitBody;
  } catch {
    return json(
      {
        ok: false,
        code: "bad_request",
        title: "请求无效",
        detail: "请刷新页面后重试",
        fieldHint: "提交失败",
      },
      400,
    );
  }

  const mode = String(body.mode || "homepage");
  const url = String(body.url || "").trim();
  const productLine = String(body.productLine || "").trim();
  const normalizedUrl = normalizeShopUrl(url) || url;

  if (!url) {
    return json(
      {
        ok: false,
        code: "empty_url",
        title: "还差一步",
        detail: "请先粘贴链接",
        fieldHint: "请填写链接",
      },
      400,
    );
  }

  if (mode === "other") {
    const slug = String(body.productSlug ?? "").trim();
    const selected = slug ? getProduct(slug) : undefined;
    if (slug && (!selected || selected.platform !== productLine)) {
      return json({ ok: false, code: "invalid_selection", title: "商品分类不匹配", fieldHint: "请重新选择分类" }, 400);
    }
    // Older clients send only deliveryType. New clients select the exact SKU.
    const deliveryType = selected?.deliveryType ?? String(body.deliveryType || "").trim();
    if (!productLine || !deliveryType) {
      return json(
        {
          ok: false,
          code: "need_selection",
          title: "请选完整",
          detail: "商品线和类型都要选好",
          fieldHint: "请选择商品线与类型",
        },
        400,
      );
    }

    let duplicate = false;
    try {
      const db = openShopsDb(process.env.SHOPS_DB_PATH || join(process.cwd(),"data","shops.sqlite"));
      const prior = findSuccessfulProbeByInputUrl(db, normalizedUrl, {
        detectedKind: DETAIL_VERIFY_KIND,
      });
      duplicate = !!prior;
      // A legacy verification by URL alone is not evidence for this SKU.
      if (duplicate && !selected) {
        return json({
          ok: true,
          code: "detail_duplicate",
          duplicate: true,
          title: "已经核对过",
          detail: "这条商品链接之前已经通过核对，无需重复提交",
          fieldHint: "链接已提交过",
        });
      }
    } catch {
      // DB 不可用时仍允许继续核对，不挡主流程
    }

    const fetched = await fetchDetailPageTitle(url);
    if (!fetched.ok) {
      return json(
        {
          ok: false,
          code: fetched.code || "page_unreachable",
          title: "打不开商品页",
          detail: fetched.error || "请换一条可公开访问的详情链接",
          fieldHint: fetched.error || "链接或页面有问题",
        },
        422,
      );
    }

    const verified = verifyDetailOfferAgainstType({
      title: fetched.title!,
      platform: productLine,
      deliveryType,
    });

    if (selected && verified.productSlug && verified.productSlug !== selected.slug) {
      return json({
        ok: false, code: "product_mismatch", title: "商品分类不匹配",
        detail: verified.productName ? "识别为「" + verified.productName + "」" : "请重新选择分类",
        fieldHint: "请核对商品分类",
      }, 422);
    }
    if (!verified.ok) {
      return json(
        {
          ok: false,
          code: verified.code || "classify_mismatch",
          title: "和所选类型对不上",
          detail: verified.detail || "请调整选择或换链接",
          fieldHint: verified.fieldHint || "不符合当前归类",
          titleText: verified.title,
          productSlug: verified.productSlug,
          productName: verified.productName,
        },
        422,
      );
    }

    if (duplicate) {
      return json({ ok: true, duplicate: true, code: "detail_duplicate", title: "已核对过", detail: verified.productName });
    }
    try {
      const db = openShopsDb(process.env.SHOPS_DB_PATH || join(process.cwd(),"data","shops.sqlite"));
      appendShopProbeRun(db, {
        shopId: null,
        inputUrl: normalizedUrl,
        ok: true,
        detectedKind: DETAIL_VERIFY_KIND,
        error: null,
      });
    } catch {
      // 记不住也不影响本次核对结果
    }

    return json({
      ok: true,
      code: "detail_matched",
      title: "核对通过",
      detail: `已识别为「${verified.productName}」`,
      productSlug: verified.productSlug,
      productName: verified.productName,
      titleText: verified.title,
    });
  }

  // homepage
  const probed = await probeShopUrl(url);
  if (!probed?.ok) {
    const friendly = friendlyHomepageFailure(probed || {});
    return json(
      {
        ok: false,
        ...friendly,
      },
      friendly.code === "upstream_unavailable" ? 503 : 422,
    );
  }

  try {
    const db = openShopsDb(process.env.SHOPS_DB_PATH || join(process.cwd(),"data","shops.sqlite"));
    const upsert = db.transaction(() => upsertShopFromProbe(probed, {
      db,
      submittedBy: "user",
      inputUrl: normalizedUrl,
    })).immediate();
    if (upsert.action === "disabled") return json({ ok:false, code:"shop_disabled", title:"该店铺已停用", detail:"请联系管理员核查" },409);
    if (upsert.action === "rejected") {
      return json(
        {
          ok: false,
          code: "upsert_rejected",
          title: "未能写入",
          detail: "店铺检查未通过，请换一条首页链接",
          fieldHint: "未通过检查",
        },
        422,
      );
    }

    // probeShopUrl is .mjs — success branch has name, but TS union doesn't narrow it
    const shopName =
      String((probed as { name?: string }).name || "").trim() || upsert.id;
    if (upsert.action === "skipped") {
      const row = getShop(db, upsert.id) as { last_collect_ok: number | null; status: string } | undefined;
      const waiting = row?.last_collect_ok !== 1 || row?.status === "resting";
      return json({
        ok: true,
        code: "shop_duplicate",
        duplicate: true,
        title: waiting ? "已登记，商品待同步" : "已经收录过",
        detail: waiting
          ? `「${shopName}」已登记。店铺首页核验通过不代表商品已同步，系统将按排期复查。`
          : `「${shopName}」已在采集列表里，无需重复提交`,
        fieldHint: waiting ? "无需重复提交" : "店铺已存在",
        shopId: upsert.id,
        shopName,
      });
    }

    // The persistent worker is the only catalog writer, even for new submissions.
    return json({
      ok: true,
      code: upsert.action === "inserted" ? "shop_inserted" : "shop_updated",
      title: upsert.action === "inserted" ? "已收录" : "已更新",
      detail:
        upsert.action === "inserted"
          ? `「${shopName}」已加入采集队列`
          : `「${shopName}」信息已刷新`,
      shopId: upsert.id,
      shopName,
      collectKicked: false,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return json(
      {
        ok: false,
        code: "server_error",
        title: "服务暂时不可用",
        detail: /no such file|ENOENT|shops\.sqlite/i.test(msg)
          ? "店铺档案未就绪，请稍后再试"
          : "请稍后重试",
        fieldHint: "暂时无法提交",
      },
      500,
    );
  }
}
