import type {OfferWithSource} from "./types";
export function offerHay(offer: Pick<OfferWithSource,"sourceTitle"|"source"|"tags">): string {
  return [offer.sourceTitle, offer.source.name, ...offer.tags].join("\n");
}

export function matchesDeliveryType(
  offer: Pick<OfferWithSource,"sourceTitle"|"source"|"tags">,
  selected: string,
  productDeliveryType: string
): boolean {
  if (!selected) return true;
  if (productDeliveryType === selected) return true;
  const hay = offerHay(offer);
  if (selected === "中转服务") {
    return /镜像站|网页镜像|镜像|mirror|网页中转|共享中转|中转站|中转|额度|号池|倍率|美金|astra|flare|天卡|周卡/.test(
      hay
    );
  }
  if (selected === "辅助服务") {
    return /周边|辅助|提链|扫码|自助充值|额度重置|代操作|服务包|协助|退款|教程/.test(hay) &&
      !/镜像站|网页镜像|号池|倍率|加油包|api\s*key/.test(hay);
  }
  if (selected === "成品账号") {
    return /成品号|成品账号|普号|白号|长效|成品|free/.test(hay);
  }
  if (selected === "接码/验证") {
    return /kyc|persona|人脸|真人认证|实名认证|接码|验证码/.test(hay);
  }
  if (selected === "额度充值") {
    return /加油包|add-?on|积分包|额度包|额度充值|点数充值|补充积分|flow\s*积分|flow积分/.test(hay) &&
      !/号池|api\s*key|日卡|周卡|网页镜像/.test(hay);
  }
  if (selected === "充值/开通") {
    return /充值|开通|代充|直充|兑换链接|激活链接|订阅链接|cdk|卡密|自备账号|充自己/.test(hay) &&
      !/成品号|家庭组席位|拼车|镜像站|号池站/.test(hay);
  }
  if (selected === "订阅/会员") {
    return /订阅|会员|代充|直充|月卡|年卡|正价|pro\+|promax|pro max|power/.test(hay) &&
      !/镜像站|网页镜像|号池|加油包/.test(hay);
  }
  return hay.includes(selected);
}
