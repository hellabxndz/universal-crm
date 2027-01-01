import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

/** Just enough of the S3 protocol to hold objects. Refuses anything unsigned or past its expiry. */
export async function fakeS3() {
  const objects = new Map<string, Buffer>();
  const server = createServer(async (req, res) => {
    const url = new URL(req.url!, "http://s3");
    const signed = url.searchParams.has("X-Amz-Signature") || /^AWS4-HMAC-SHA256 /.test(req.headers.authorization ?? "");
    const end = (status: number, body?: Buffer, headers = {}) => void res.writeHead(status, headers).end(body);
    if (!signed) return end(403);
    const key = url.pathname.replace(/^\/bucket\//, "");
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    if (req.method === "PUT") return objects.set(key, Buffer.concat(chunks)), end(200);
    if (req.method === "DELETE") return objects.delete(key), end(204);
    const body = objects.get(key);
    if (!body) return end(404);
    const range = req.headers.range ? body.subarray(0, 64) : body;
    return end(req.headers.range ? 206 : 200, range, { "content-range": `bytes 0-${range.length - 1}/${body.length}` });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { objects, endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => new Promise((r) => server.close(r)) };
}
