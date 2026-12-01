/**
 * TEST ONLY. Minimal Upstash-REST-compatible HTTP front for a local redis-server, so the production
 * RedisStore code path (fetch -> REST -> Lua) is exercised without any external service.
 */
import { createServer, type Server } from "node:http";
import { connect, type Socket } from "node:net";

function encode(args: string[]) {
  return `*${args.length}\r\n` + args.map((a) => `$${Buffer.byteLength(a)}\r\n${a}\r\n`).join("");
}
function parse(buf: Buffer, i = 0): [any, number] | null {
  const nl = buf.indexOf("\r\n", i);
  if (nl < 0) return null;
  const t = String.fromCharCode(buf[i]), line = buf.toString("utf8", i + 1, nl), next = nl + 2;
  if (t === "+") return [line, next];
  if (t === "-") return [{ __err: line }, next];
  if (t === ":") return [Number(line), next];
  if (t === "$") {
    const n = Number(line);
    if (n < 0) return [null, next];
    if (buf.length < next + n + 2) return null;
    return [buf.toString("utf8", next, next + n), next + n + 2];
  }
  if (t === "*") {
    const n = Number(line);
    if (n < 0) return [null, next];
    const out = [];
    let p = next;
    for (let k = 0; k < n; k++) { const r = parse(buf, p); if (!r) return null; out.push(r[0]); p = r[1]; }
    return [out, p];
  }
  throw new Error("bad RESP");
}

export class Conn {
  private sock: Socket;
  private buf = Buffer.alloc(0);
  private waiters: ((v: any) => void)[] = [];
  constructor(port: number) {
    this.sock = connect(port, "127.0.0.1");
    this.sock.on("data", (d) => {
      this.buf = Buffer.concat([this.buf, d]);
      let r;
      while (this.waiters.length && (r = parse(this.buf))) { this.buf = this.buf.subarray(r[1]); this.waiters.shift()!(r[0]); }
    });
  }
  send(args: string[]) { return new Promise<any>((res) => { this.waiters.push(res); this.sock.write(encode(args)); }); }
  close() { this.sock.destroy(); }
}

export async function startShim(redisPort: number, token: string, port = 0): Promise<{ url: string; server: Server; conn: Conn }> {
  const conn = new Conn(redisPort);
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", async () => {
      res.setHeader("content-type", "application/json");
      if (req.headers.authorization !== `Bearer ${token}`) { res.statusCode = 401; return res.end(JSON.stringify({ error: "Unauthorized" })); }
      const r = await conn.send(JSON.parse(body));
      if (r && typeof r === "object" && "__err" in r) { res.statusCode = 400; return res.end(JSON.stringify({ error: r.__err })); }
      res.end(JSON.stringify({ result: r }));
    });
  });
  await new Promise<void>((r) => server.listen(port, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${(server.address() as any).port}`, server, conn };
}
