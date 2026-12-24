/** Minimal reader for safetensors files that hold only 2-D float32 tensors. */
export interface Tensor {
  rows: number;
  cols: number;
  data: Float32Array;
}

export function parseSafetensors(buffer: ArrayBuffer): Record<string, Tensor> {
  if (buffer.byteLength < 8) throw new Error("Not a safetensors file: too short");
  const headerLength = Number(new DataView(buffer).getBigUint64(0, true));
  const base = 8 + headerLength;
  if (headerLength <= 0 || base > buffer.byteLength) {
    throw new Error("Not a safetensors file: bad header length");
  }
  const header = JSON.parse(
    new TextDecoder().decode(new Uint8Array(buffer, 8, headerLength))
  ) as Record<string, { dtype: string; shape: number[]; data_offsets: [number, number] }>;

  const tensors: Record<string, Tensor> = {};
  for (const [name, info] of Object.entries(header)) {
    if (name === "__metadata__") continue;
    const [start, end] = info.data_offsets;
    const [rows, cols] = info.shape;
    if (info.dtype !== "F32" || info.shape.length !== 2) {
      throw new Error(`${name}: expected a 2-D F32 tensor, got ${info.dtype} [${info.shape}]`);
    }
    if (end - start !== rows * cols * 4 || base + end > buffer.byteLength) {
      throw new Error(`${name}: byte range does not match its shape`);
    }
    // slice() copies, which also guarantees 4-byte alignment.
    tensors[name] = { rows, cols, data: new Float32Array(buffer.slice(base + start, base + end)) };
  }
  return tensors;
}
