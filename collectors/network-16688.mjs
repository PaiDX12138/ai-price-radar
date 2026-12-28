// Opt in on Aliyun VPC hosts only. Never change process-wide DNS or fetch.
import { Resolver } from "node:dns/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import ipaddr from "ipaddr.js";

const host = "www.16688.com.cn";
const origin = "https://" + host;
export const marker16688 = () => join(process.cwd(),"data","catalog",".shop16688-aliyun-vpc");

export function makeLookup(resolve4, clock = Date.now, expectedHost=host) {
  let addresses = [], expires = 0, cursor = 0, resolving;
  async function next() {
    if (clock() >= expires) {
      resolving ??= Promise.resolve().then(() => resolve4(expectedHost, {ttl:true})).then(records => {
        if (!records.length || records.some(({address}) =>
          !ipaddr.IPv4.isValidFourPartDecimal(address) || ipaddr.parse(address).range() !== "unicast")) {
          throw Object.assign(new Error("Invalid public A record"), {code:"INVALID_DNS_RECORD"});
        }
        addresses = records.map(({address}) => address);
        expires = clock() + 1000 * Math.min(120, ...records.map(r => Math.max(0, r.ttl || 0)));
        cursor = 0;
      }).finally(() => { resolving = undefined; });
      await resolving;
    }
    const first = cursor++ % addresses.length;
    return addresses.slice(first).concat(addresses.slice(0,first));
  }
  return (hostname, opts, cb) => {
    if (hostname !== expectedHost) return cb(new Error("16688 hostname mismatch"));
    next().then(ips => opts.all ? cb(null,ips.map(address => ({address,family:4}))) : cb(null,ips[0],4),cb);
  };
}

export async function createTransport(expectedHost=host) {
  const {Agent, fetch} = await import("undici");
  const resolver = new Resolver({timeout:2500,tries:2});
  resolver.setServers(["100.100.2.136","100.100.2.138"]);
  const lookup = makeLookup(resolver.resolve4.bind(resolver),Date.now,expectedHost);
  const dispatcher = new Agent({connections:2,keepAliveMaxTimeout:30000,
    connect:{family:4,timeout:8000,lookup,rejectUnauthorized:true}});
  const request=(url,init)=>{
    const target=new URL(url);
    if(target.origin!=="https://"+expectedHost||target.username||target.password)throw Error("origin mismatch");
    return fetch(url,{...init,dispatcher,redirect:"error"});
  };
  request.close=()=>dispatcher.close();
  return request;
}

// Only anonymous storefront POSTs. No order creation or arbitrary paths.
const endpoints=new Set(["/shopApi/shop/detail","/shopApi/goods/list",
  "/shopApi/payment/list","/shopApi/payment/quotePrice"]);
export function createVpcReader(create=createTransport){
  let transport;
  return async function request(url,init) {
    const target=new URL(url);
    if(target.origin!==origin || target.username || target.password || target.search || target.hash ||
      init?.method!=="POST" || !endpoints.has(target.pathname))throw Error("Unexpected 16688 endpoint");
    transport??=Promise.resolve(create()).catch(error=>{transport=undefined;throw error});
    return (await transport)(target.href,{...init,redirect:"error"});
  };
}
export const vpcFetch16688=createVpcReader();

export function transport16688() {
  return existsSync(marker16688()) ? vpcFetch16688 : globalThis.fetch;
}

// Log only error codes, never request parameters, credentials or raw HTML.
export function networkError(error) {
  const codes = new Set([error,error?.cause,...(error?.cause?.errors ?? [])]
    .map(e=>e?.code).filter(c=>typeof c==="string" && /^[A-Z][A-Z0-9_]{1,50}$/.test(c)));
  return codes.size ? "fetch failed: "+[...codes].join(",") : error?.message || "fetch failed";
}
