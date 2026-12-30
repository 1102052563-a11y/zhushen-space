// 只读封面目录。原图与缩略图使用内容指纹，允许不同版本的客户端共用缓存。
export async function onRequest({ request, env }) {
  const path = new URL(request.url).pathname;
  if (!/^\/world-covers\/[a-f0-9]{32}\.(?:jpg|webp|png)(?:\.sm\.webp)?$/.test(path)) {
    return new Response('Not found', { status: 404 });
  }
  if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 405 });
  const bucket = env.R2_BUCKET;
  if (!bucket) return new Response(null, { status: 503 });
  const key = path.slice(1);
  const obj = request.method === 'HEAD' ? await bucket.head(key) : await bucket.get(key);
  if (!obj) return new Response(null, { status: 404 });
  const headers = new Headers({
    'Access-Control-Allow-Origin': '*',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'public, max-age=31536000, immutable',
    'ETag': obj.httpEtag,
    'Content-Length': String(obj.size),
  });
  obj.writeHttpMetadata(headers);
  return new Response(obj.body ?? null, { headers });
}
