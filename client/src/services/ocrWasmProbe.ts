/** Read just the requested prefix, cancelling a full-body response after
 * its first chunks. Do not turn a 14-30 MB diagnostic into a full download. */
export async function readWasmHeader(response: Response): Promise<Uint8Array> {
  if (!response.body) return new Uint8Array((await response.arrayBuffer()).slice(0, 4));
  const reader = response.body.getReader();
  const prefix = new Uint8Array(4);
  let count = 0;
  try {
    while (count < prefix.length) {
      const next = await reader.read();
      if (next.done) break;
      const bytes = next.value.subarray(0, prefix.length - count);
      prefix.set(bytes, count);
      count += bytes.length;
    }
  } finally {
    // Do not await a potentially tee'd stream's cancellation; owners of a
    // separate consumer can still finish, but this probe allocates four bytes.
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  return prefix.subarray(0, count);
}
