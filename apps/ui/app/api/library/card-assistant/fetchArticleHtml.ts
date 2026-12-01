import "server-only";
import sniffHtmlEncoding from "html-encoding-sniffer";
import { Resolver } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { BlockList, isIP } from "node:net";
import { PassThrough } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createBrotliDecompress, createGunzip } from "node:zlib";

const maxBytes = 2 * 1024 * 1024;
const maxRedirects = 3;
const redirects = new Set([301, 302, 303, 307, 308]);

// IANA IPv4/IPv6 Special-Purpose Address Registries, multicast, and the Azure host service.
const special = new BlockList();
for (const [address, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.31.196.0", 24], ["192.52.193.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16],
  ["192.175.48.0", 24], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24],
  ["224.0.0.0", 4], ["240.0.0.0", 4], ["168.63.129.16", 32],
] as const) special.addSubnet(address, bits, "ipv4");
for (const [address, bits] of [
  ["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["2620:4f:8000::", 48], ["3fff::", 20],
] as const) special.addSubnet(address, bits, "ipv6");
const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");

function publicAddress(address: string) {
  switch (isIP(address)) {
    case 4: return !special.check(address, "ipv4");
    case 6: return globalV6.check(address, "ipv6") && !special.check(address, "ipv6");
    default: return false;
  }
}

async function resolvePublicHost(host: string, signal: AbortSignal): Promise<string> {
  if (isIP(host)) {
    if (!publicAddress(host)) throw Error("article_address_unavailable");
    return host;
  }
  if (!host.includes(".") || /(?:^|\.)(?:localhost|local|internal|onion|invalid|test|alt|example|arpa)$/.test(host)) {
    throw Error("article_address_unavailable");
  }
  const resolver = new Resolver();
  const cancel = () => resolver.cancel();
  signal.addEventListener("abort", cancel, { once: true });
  try {
    signal.throwIfAborted();
    // Absolute DNS names avoid the server's private search domains.
    const answers = await Promise.allSettled([resolver.resolve4(host + "."), resolver.resolve6(host + ".")]);
    signal.throwIfAborted();
    const addresses = answers.flatMap(result => result.status === "fulfilled" ? result.value : []);
    if (!addresses.length || !addresses.every(publicAddress)) throw Error("article_address_unavailable");
    return addresses[0];
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}

async function readHtml(response: http.IncomingMessage, signal: AbortSignal) {
  const contentType = response.headers["content-type"] ?? "";
  const mediaType = contentType.split(";", 1)[0].trim().toLowerCase();
  if (mediaType !== "text/html" && mediaType !== "application/xhtml+xml") throw Error("article_not_html");
  if (Number(response.headers["content-length"]) > maxBytes) throw Error("article_too_large");
  const encoding = (response.headers["content-encoding"] ?? "identity").trim().toLowerCase();
  if (!["identity", "gzip", "br"].includes(encoding)) throw Error("article_encoding_unavailable");
  const decoder = encoding === "br" ? createBrotliDecompress() : encoding === "gzip" ? createGunzip() : new PassThrough();
  const chunks: Buffer[] = [];
  let size = 0;
  await pipeline(response, async function* (wire: AsyncIterable<Buffer>) {
    let transferSize = 0;
    for await (const chunk of wire) {
      transferSize += chunk.length;
      if (transferSize > maxBytes) throw Error("article_too_large");
      yield chunk;
    }
  }, decoder, async (decoded: AsyncIterable<Buffer>) => {
    for await (const chunk of decoded) {
      size += chunk.length;
      if (size > maxBytes) throw Error("article_too_large");
      chunks.push(chunk);
    }
  }, { signal });
  const charset = /;\s*charset\s*=\s*["']?([^\s;"']+)/i.exec(contentType)?.[1];
  const bytes = Buffer.concat(chunks, size);
  const encodingLabel = sniffHtmlEncoding(bytes, { transportLayerEncodingLabel: charset, defaultEncoding: "utf-8" });
  return new TextDecoder(encodingLabel).decode(bytes);
}

/** Read one bounded public document. No page subresources or caller credentials are requested. */
export async function fetchArticleHtml(input: string, signal: AbortSignal): Promise<string> {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(10_000)]);
  if (input.length > 8192) throw Error("article_url_unavailable");
  let url = new URL(input);
  for (let hop = 0; hop <= maxRedirects; hop++) {
    deadline.throwIfAborted();
    if (url.href.length > 8192 || (url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password || url.port) {
      throw Error("article_url_unavailable");
    }
    const host = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
    const address = await resolvePublicHost(host, deadline);
    // Connect directly to the vetted address. Host and TLS verification still use the origin name.
    const secure = url.protocol === "https:";
    const response = await new Promise<http.IncomingMessage>((resolve, reject) => {
      const transport = secure ? https : http;
      const request = transport.get({
        hostname: address, path: url.pathname + url.search, agent: false, signal: deadline,
        maxHeaderSize: 16 * 1024, rejectUnauthorized: true,
        ...(secure && !isIP(host) ? { servername: host } : {}),
        headers: { Host: url.host, Accept: "text/html, application/xhtml+xml", "Accept-Encoding": "gzip, br" },
      }, resolve);
      request.on("error", reject);
    });
    try {
      if (redirects.has(response.statusCode ?? 0)) {
        const location = response.headers.location;
        if (!location || hop === maxRedirects) throw Error("article_redirect_unavailable");
        url = new URL(location, url);
        continue;
      }
      if (response.statusCode !== 200) throw Error("article_response_unavailable");
      return await readHtml(response, deadline);
    } finally {
      response.destroy();
    }
  }
  throw Error("article_redirect_unavailable");
}
