// @vitest-environment node
import { EventEmitter } from "node:events";
import { Resolver } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { Readable } from "node:stream";
import { brotliCompressSync, gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchArticleHtml } from "@/app/api/library/card-assistant/fetchArticleHtml";

const fresh = () => new AbortController().signal;
const site = "https://news.example.org/story?a=1#heading";
const address = "93.184.216.34";

function response(statusCode: number, headers: http.IncomingHttpHeaders, chunks: Buffer[] = []) {
  return Object.assign(Readable.from(chunks), { statusCode, headers });
}

function deliver(transport: typeof https | typeof http, reply: ReturnType<typeof response>) {
  vi.mocked(transport.get).mockImplementationOnce((...args: unknown[]) => {
    const receive = args[1] as (res: typeof reply) => void;
    queueMicrotask(() => receive(reply));
    return new EventEmitter() as http.ClientRequest;
  });
}

describe("fetchArticleHtml", () => {
  beforeEach(() => {
    vi.spyOn(Resolver.prototype, "resolve4").mockResolvedValue([address] as never);
    vi.spyOn(Resolver.prototype, "resolve6").mockResolvedValue([] as never);
    vi.spyOn(http, "get").mockImplementation(() => { throw Error("unexpected request"); });
    vi.spyOn(https, "get").mockImplementation(() => { throw Error("unexpected request"); });
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it("uses the verified socket address and original TLS name; sends only article headers", async () => {
    deliver(https, response(200, {"content-type":"text/html; charset=windows-1252"}, [Buffer.from([0x63,0x61,0x66,0xe9])]));
    expect(await fetchArticleHtml(site, fresh())).toBe("café");
    expect(Resolver.prototype.resolve4).toHaveBeenCalledWith("news.example.org.");
    expect(https.get).toHaveBeenCalledWith(expect.objectContaining({
      hostname:address, servername:"news.example.org", path:"/story?a=1", agent:false, rejectUnauthorized:true,
      headers:{Host:"news.example.org",Accept:"text/html, application/xhtml+xml","Accept-Encoding":"gzip, br"},
    }),expect.any(Function));
  });

  it.each(['<meta charset="windows-1252">','<meta content="text/html; charset=windows-1252" http-equiv="Content-Type">'])(
    "recognizes a legacy encoding declared only in HTML", async declaration => {
      const prefix = "<!-- <meta charset=utf-8> -->" + declaration;
      deliver(https,response(200,{"content-type":"text/html"},[Buffer.from(prefix),Buffer.from([0xe9])]));
      expect(await fetchArticleHtml(site, fresh())).toBe(prefix + "é");
    },
  );

  it("uses the BOM ahead of the HTTP charset and the HTTP charset ahead of HTML", async () => {
    const headers = {"content-type":"text/html; charset=windows-1252"};
    const article = "<meta charset=utf-8>é";
    deliver(https,response(200,headers,[Buffer.from("\ufeff" + article)]));
    expect(await fetchArticleHtml(site, fresh())).toBe(article);
    deliver(https,response(200,headers,[Buffer.from(article,"latin1")]));
    expect(await fetchArticleHtml(site, fresh())).toBe(article);
  });

  it.each(["file:///article", "https://reader:password@news.example.org/", "http://news.example.org:443/",
    "http://127.0.0.1/", "http://169.254.0.2/", "http://168.63.129.16/", "http://[::1]/",
    "http://[::ffff:7f00:1]/", "http://[64:ff9b::1]/", "http://[2001:db8::1]/", "https://service.local/",
  ])("rejects a disallowed URL before opening a socket", async input => {
    await expect(fetchArticleHtml(input, fresh())).rejects.toThrow();
    expect(http.get).not.toHaveBeenCalled();
    expect(https.get).not.toHaveBeenCalled();
  });

  it("rejects mixed public and private DNS answers", async () => {
    vi.mocked(Resolver.prototype.resolve6).mockResolvedValue(["fd00::10"] as never);
    await expect(fetchArticleHtml(site, fresh())).rejects.toThrow("article_address_unavailable");
    expect(https.get).not.toHaveBeenCalled();
  });

  it("resolves every redirect again, including redirects on the same origin", async () => {
    vi.mocked(Resolver.prototype.resolve4).mockResolvedValueOnce([address] as never).mockResolvedValueOnce(["10.2.3.4"] as never);
    const redirect = response(302, {location:"/other"});
    deliver(https,redirect);
    await expect(fetchArticleHtml(site, fresh())).rejects.toThrow("article_address_unavailable");
    expect(redirect.destroyed).toBe(true);
    expect(https.get).toHaveBeenCalledTimes(1);
  });

  it("accepts public IPv6 and a redirect with different authority", async () => {
    deliver(https, response(301, {location:"http://[2606:4700:4700::1111]/page"}));
    deliver(http, response(200, {"content-type":"application/xhtml+xml"}, [Buffer.from("<p>Hallo</p>")]));
    expect(await fetchArticleHtml(site, fresh())).toBe("<p>Hallo</p>");
    expect(http.get).toHaveBeenCalledWith(expect.objectContaining({
      hostname:"2606:4700:4700::1111",headers:expect.objectContaining({Host:"[2606:4700:4700::1111]"}),
    }),expect.any(Function));
  });

  it("bounds redirect chains", async () => {
    for (let count = 0; count < 4; count++) deliver(https, response(307, {location:"/next"}));
    await expect(fetchArticleHtml(site, fresh())).rejects.toThrow("article_redirect_unavailable");
    expect(https.get).toHaveBeenCalledTimes(4);
  });

  it.each([
    {headers:{"content-type":"application/pdf"},error:"article_not_html"},
    {headers:{"content-type":"text/html","content-encoding":"unknown"},error:"article_encoding_unavailable"},
    {headers:{"content-type":"text/html","content-length":"3000000"},error:"article_too_large"},
  ])("rejects an unsupported response and closes its stream", async ({headers,error}) => {
    const denied = response(200,headers);
    deliver(https,denied);
    await expect(fetchArticleHtml(site, fresh())).rejects.toThrow(error);
    expect(denied.destroyed).toBe(true);
  });

  it("enforces the actual byte count for streamed HTML", async () => {
    const large = response(200, {"content-type":"text/html"}, [Buffer.alloc(1024 * 1024),Buffer.alloc(1024 * 1024 + 1)]);
    deliver(https,large);
    await expect(fetchArticleHtml(site, fresh())).rejects.toThrow("article_too_large");
    expect(large.destroyed).toBe(true);
  });

  it.each([["gzip",gzipSync],["br",brotliCompressSync]] as const)(
    "reads bounded %s HTML and also limits decompressed bytes", async (encoding, compress) => {
      const headers = {"content-type":"text/html","content-encoding":encoding};
      const article = "<p>Artikel</p>";
      deliver(https,response(200,headers,[compress(article)]));
      expect(await fetchArticleHtml(site, fresh())).toBe(article);
      deliver(https,response(200,headers,[compress(Buffer.alloc(2 * 1024 * 1024 + 1))]));
      await expect(fetchArticleHtml(site, fresh())).rejects.toThrow("article_too_large");
    },
  );

  it("cancels DNS work before opening any socket", async () => {
    const controller = new AbortController();
    let finish!: (value: string[]) => void;
    vi.mocked(Resolver.prototype.resolve4).mockReturnValue(new Promise<string[]>(resolve => {finish=resolve;}) as never);
    const cancel = vi.spyOn(Resolver.prototype,"cancel").mockImplementation(() => finish([]));
    const pending = fetchArticleHtml(site,controller.signal);
    controller.abort();
    await expect(pending).rejects.toThrow();
    expect(cancel).toHaveBeenCalledOnce();
    expect(https.get).not.toHaveBeenCalled();
  });
});
