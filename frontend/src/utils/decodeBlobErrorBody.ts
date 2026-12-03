import type { AxiosError } from 'axios';

/**
 * Replace a JSON error body that arrived as a Blob with the parsed JSON.
 *
 * A request made with `responseType: 'blob'` (CSV/file exports) still gets
 * `error.response.data` decoded as a Blob even when the server returned a JSON
 * error body (403/500) instead of the expected file — axios applies the
 * configured responseType to error responses too. Every downstream reader
 * (toAppError/getErrorMessage, reportApiError's support-code extraction, and
 * the interceptors' own step-up and 503 checks, which read `data.code`)
 * expects parsed JSON, so an undecoded Blob silently loses the backend's
 * detail message and support code. Both the global client and the module
 * factory call this first in their error interceptors.
 */
export async function decodeBlobErrorBody(error: AxiosError): Promise<void> {
  const data: unknown = error.response?.data;
  if (!(data instanceof Blob) || !data.type.includes('json') || !error.response) return;
  try {
    error.response.data = JSON.parse(await data.text()) as unknown;
  } catch {
    // Not decodable JSON (e.g. an HTML error page from a proxy) — leave the
    // Blob as is; downstream code already falls back to statusText or
    // error.message rather than throwing on it.
  }
}
