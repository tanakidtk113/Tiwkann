export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export async function api(path, options = {}) {
  const headers = new Headers(options.headers);
  if (options.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const method = (options.method || "GET").toUpperCase();
  const canRetry = method === "GET";
  const maxAttempts = canRetry ? 3 : 1;
  let response;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      response = await fetch(path, {
        ...options,
        headers,
        credentials: "same-origin",
      });
    } catch (error) {
      if (error.name === "AbortError") throw error;
      if (attempt + 1 === maxAttempts) {
        throw new ApiError(
          "เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ กรุณาตรวจสอบว่าเซิร์ฟเวอร์กำลังทำงาน แล้วลองอีกครั้ง",
          0
        );
      }

      await new Promise((resolve) =>
        setTimeout(resolve, 200 * 2 ** attempt)
      );
      continue;
    }

    if (canRetry && response.status >= 500 && attempt + 1 < maxAttempts) {
      await new Promise((resolve) =>
        setTimeout(resolve, 200 * 2 ** attempt)
      );
      continue;
    }
    break;
  }

  const contentType = response.headers.get("content-type") || "";
  if (!contentType.includes("application/json") && !contentType.includes("+json")) {
    throw new ApiError(
      response.ok
        ? "เซิร์ฟเวอร์ตอบกลับข้อมูลในรูปแบบที่ไม่ถูกต้อง"
        : "เซิร์ฟเวอร์ขัดข้อง กรุณาลองอีกครั้ง",
      response.status
    );
  }

  let result;
  try {
    result = await response.json();
  } catch {
    throw new ApiError("เซิร์ฟเวอร์ตอบกลับข้อมูลไม่ถูกต้อง", response.status);
  }

  if (!response.ok) {
    throw new ApiError(
      result.message || `คำขอล้มเหลว (${response.status})`,
      response.status
    );
  }

  return result;
}
