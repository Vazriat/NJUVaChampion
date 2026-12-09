/**
 * 上传前图片压缩。
 *
 * 手机截图 / 拍照动辄 3-6MB，转成 base64 再涨 33%。赛果申报是把「全部小局截图」
 * 塞进同一个 JSON body 一次 POST 的，三张图就能顶到 10-20MB：
 *   - nginx client_max_body_size 20m 挡在门口 → 413，响应体是 HTML，前端只能显示「提交失败」
 *   - axios 全局超时 10 秒 → 4G 上传根本传不完，拿不到 response，同样显示「提交失败」
 * 因此凡是"用户选图后随 JSON 一起回传"的入口，都必须先过这里。
 *
 * 与 app/verify/page.tsx 的认证材料压缩保持同一套参数（长边 1600px，PNG 超限转 JPEG）。
 */
export const MAX_EDGE = 1600;
/** base64 字符串长度阈值，约等于 1.1MB 二进制 */
export const SOFT_BASE64_LEN = 1.5 * 1024 * 1024;

const loadImage = (src: string): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("图片解析失败"));
    img.src = src;
  });

/**
 * 压缩 data URL。体积本来就小、或不是位图（gif/svg）时原样返回。
 * 失败一律回退原图，绝不让压缩本身阻断上传。
 */
export async function compressDataUrl(dataUrl: string, mime: string): Promise<string> {
  if (!dataUrl) return dataUrl;
  if (!mime?.startsWith("image/") || mime === "image/gif" || mime === "image/svg+xml") {
    return dataUrl;
  }
  if (dataUrl.length <= SOFT_BASE64_LEN) return dataUrl;
  try {
    const img = await loadImage(dataUrl);
    const scale = Math.min(1, MAX_EDGE / Math.max(img.width, img.height));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return dataUrl;
    // 铺白底：PNG 透明背景直接转 JPEG 会变黑
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    let out = canvas.toDataURL("image/png");
    if (out.length > SOFT_BASE64_LEN) out = canvas.toDataURL("image/jpeg", 0.82);
    return out.length < dataUrl.length ? out : dataUrl;
  } catch {
    return dataUrl;
  }
}
