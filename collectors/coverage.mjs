// Only call this for an explicit application-level refusal from a shop API.
// A missing link can point to a renamed shop; it is NOT a closure signal.
export function withdrawalState(message) {
  const msg=String(message || "").trim();
  if (/^(?:该)?(?:商家|商户|店铺)已(?:注销|被关闭交易|关闭交易|关闭)(?:$|[，,。！!])/.test(msg)) return "closed";
  if (/^(?:(?:该)?(?:商家|商户|店铺))?(?:已打烊|暂停营业|打烊\d+天|暂时休息一段时间)(?:$|[，,。！!])/.test(msg)) return "dayang";
  return null;
}

// Diagnostic labels only. A DNS failure, HTTP 404 or empty shop is not proof
// of item removal. Do not feed these labels back into stock or lifecycle.
export function shopEvidence(s, counts, now=Date.now()) {
  if (!s.enabled || ["disabled","unsupported"].includes(s.status)) return "disabled";
  const msg=String(s.last_error || "");
  if (s.status==="resting" || s.last_collect_ok===0) {
    if (/店铺链接不存在/.test(msg)) return "shop_link_missing";
    if (/(?:商家|商户|店铺)已注销/.test(msg)) return "shop_deregistered";
    if (/(?:商家|商户|店铺)已被?关闭交易/.test(msg)) return "shop_closed";
    if (/店铺已打烊|暂时休息一段时间|打烊\d+天/.test(msg)) return "shop_resting";
  }
  if (s.status==="resting") {
    if (/封禁|banned/i.test(msg)) return "shop_banned";
    if (/打样|打烊|暂停营业|dayang/i.test(msg)) return "shop_resting";
    if (/已关闭交易|店铺已关闭|closed/i.test(msg)) return "shop_closed";
    return "shop_withdrawn";
  }
  if (s.last_collect_ok===0) {
    if (/\b(?:429|403|401|567)\b|限流|频率|验证码|访问受限|禁止访问|人机验证|arg1=/i.test(msg)) return "access_restricted";
    if (/HTTP (?:5\d\d)|bad gateway/i.test(msg)) return "upstream_5xx";
    if (/EAI_AGAIN|ENOTFOUND|DNS/i.test(msg)) return "dns_error";
    if (/CERT_|TLS_|SSL_|certificate/i.test(msg)) return "tls_error";
    if (/ETIMEDOUT|timeout|timed out|超时/i.test(msg)) return "timeout";
    if (/ENETUNREACH|ECONN|fetch failed|socket hang up/i.test(msg)) return "transport_error";
    if (/店铺不存在|商户不存在|店铺已注销|店铺已删除/.test(msg)) return "shop_reported_missing";
    if (/empty unconfirmed|incomplete|non-json|json|empty list|结构|列表/i.test(msg)) return "invalid_response";
    return "failure_unresolved";
  }
  if (!s.last_collect_at) return "not_yet_checked";
  if (!counts?.rows) return "no_snapshot_rows";
  if (counts.recent) return "observed";
  if (counts.explicit+counts.absent===counts.rows) return "only_removed_or_absent";
  if (counts.pending===counts.rows) return "all_pending";
  return now-Date.parse(s.last_collect_at)>=3600000 ? "collection_overdue" : "no_recent_item";
}

export function itemEvidence(o,now) {
  if (o.lifecycle==="delisted") return o.lifecycleReason==="repeated_complete_absence" ? "absent"
    : /explicit_item_removed|explicit_listing_status|商品(?:未上架|已下架|不存在|已删除)/.test(o.lifecycleReason) ? "explicit" : "legacy_unknown";
  if (o.lifecycle==="pending") return "pending";
  const age=now-Date.parse(o.lastSeenAt||o.capturedAt);
  return age>=0 && age<3600000 ? "recent" : "expired";
}
