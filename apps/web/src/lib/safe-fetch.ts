/**
 * Safely parses a Fetch Response body as JSON without throwing SyntaxError on HTML/empty 502/504 responses.
 */
export async function parseJsonSafe<T = any>(res: Response): Promise<T & { success?: boolean; message?: string }> {
  const text = await res.text();
  if (!text) {
    return { success: res.ok, message: res.ok ? undefined : `Empty server response (${res.status}).` } as any;
  }
  try {
    return JSON.parse(text);
  } catch {
    return { success: false, message: `Unexpected non-JSON server response (${res.status}).` } as any;
  }
}

/**
 * Parses a numeric input value safely, returning 0 if empty/NaN/non-finite.
 */
export function parseFiniteNumber(raw: unknown, fallback = 0): number {
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}
