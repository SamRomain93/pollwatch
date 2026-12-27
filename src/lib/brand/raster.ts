import 'server-only'

import { crc32, deflateSync, inflateSync } from 'node:zlib'

export const RASTER_KINDS = ['logo', 'favicon'] as const
export type RasterKind = (typeof RASTER_KINDS)[number]
const LIMITS = {
  logo: { bytes: 96 * 1024, pixels: 1024, area: 512 * 1024 },
  favicon: { bytes: 24 * 1024, pixels: 128, area: 128 * 128 },
} as const

const PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
const FORMATS: Record<number, { channels: number; depths: readonly number[] }> = {
  0: { channels: 1, depths: [1, 2, 4, 8, 16] },
  2: { channels: 3, depths: [8, 16] },
  3: { channels: 1, depths: [1, 2, 4, 8] },
  4: { channels: 2, depths: [8, 16] },
  6: { channels: 4, depths: [8, 16] },
}

function buildChunk(type: string, data: Buffer): Buffer {
  const chunk = Buffer.alloc(data.length + 12)
  chunk.writeUInt32BE(data.length)
  chunk.write(type, 4, 'ascii')
  data.copy(chunk, 8)
  chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4)
  return chunk
}

function cleanPng(input: Buffer, kind: RasterKind): Buffer {
  const limits = LIMITS[kind]
  const invalid = () => new Error(`Upload a valid non-interlaced PNG, at most ${limits.pixels} × ${limits.pixels} pixels and ${limits.bytes / 1024} KB.`)
  if (input.length > limits.bytes || !input.subarray(0, 8).equals(PNG)) throw invalid()

  let header: Buffer | undefined
  let palette: Buffer | undefined
  let transparency: Buffer | undefined
  const idat: Buffer[] = []
  let ended = false
  let dataEnded = false
  let rowBytes = 0
  let height = 0
  let colorType = -1
  let depth = 0

  for (let offset = 8, chunks = 0; offset < input.length;) {
    if (++chunks > 256 || offset + 12 > input.length || ended) throw invalid()
    const length = input.readUInt32BE(offset)
    const end = offset + length + 12
    if (end > input.length) throw invalid()
    const type = input.toString('latin1', offset + 4, offset + 8)
    if (!/^[A-Za-z]{2}[A-Z][A-Za-z]$/.test(type) ||
      input.readUInt32BE(end - 4) !== crc32(input.subarray(offset + 4, end - 4))) throw invalid()
    const data = input.subarray(offset + 8, end - 4)
    offset = end
    if (!header && type !== 'IHDR') throw invalid()
    if (idat.length && type !== 'IDAT') dataEnded = true

    switch (type) {
      case 'IHDR': {
        if (header || length !== 13) throw invalid()
        const width = data.readUInt32BE()
        height = data.readUInt32BE(4)
        depth = data[8]
        colorType = data[9]
        const format = FORMATS[colorType]
        if (width < 1 || height < 1 || width > limits.pixels || height > limits.pixels ||
          width * height > limits.area || !format?.depths.includes(depth) || data[10] || data[11] || data[12]) throw invalid()
        rowBytes = Math.ceil(width * format.channels * depth / 8) + 1
        header = data
        break
      }
      case 'PLTE':
        if (idat.length || palette || transparency || colorType === 0 || colorType === 4 ||
          !length || length % 3 || length > 768 || (colorType === 3 && length / 3 > 2 ** depth)) throw invalid()
        palette = data
        break
      case 'tRNS':
        if (idat.length || transparency ||
          !(colorType === 0 && length === 2 || colorType === 2 && length === 6 ||
            colorType === 3 && palette && length >= 1 && length <= palette.length / 3)) throw invalid()
        transparency = data
        break
      case 'IDAT':
        if (dataEnded || colorType === 3 && !palette) throw invalid()
        idat.push(data)
        break
      case 'IEND':
        if (length || !idat.length) throw invalid()
        ended = true
        break
      default:
        // Reject unknown critical chunks. Strip all other ancillary chunks,
        // including comments, EXIF, color profiles, and animation frames.
        if (type[0] === type[0].toUpperCase()) throw invalid()
    }
  }
  if (!header || !ended) throw invalid()
  let pixels: Buffer
  try {
    pixels = inflateSync(Buffer.concat(idat), { maxOutputLength: height * rowBytes })
  } catch {
    throw invalid()
  }
  if (pixels.length !== height * rowBytes) throw invalid()
  for (let row = 0; row < height; row++) if (pixels[row * rowBytes] > 4) throw invalid()

  const cleaned = Buffer.concat([
    PNG, buildChunk('IHDR', header), ...(palette ? [buildChunk('PLTE', palette)] : []),
    ...(transparency ? [buildChunk('tRNS', transparency)] : []), buildChunk('IDAT', deflateSync(pixels)),
    buildChunk('IEND', Buffer.alloc(0)),
  ])
  if (cleaned.length > limits.bytes) throw invalid()
  return cleaned
}

export async function validateRaster(file: File, kind: RasterKind): Promise<string> {
  const max = LIMITS[kind].bytes
  if (file.size > max || (file.type && file.type !== 'image/png')) {
    throw new Error(`Upload a PNG no larger than ${max / 1024} KB.`)
  }
  return cleanPng(Buffer.from(await file.arrayBuffer()), kind).toString('base64')
}

export function rasterDataUrl(encoded: string | null | undefined, kind: RasterKind): string | null {
  if (!encoded || encoded.length > Math.ceil(LIMITS[kind].bytes / 3) * 4 || !/^[a-z0-9+/]+={0,2}$/i.test(encoded)) return null
  try {
    const clean = cleanPng(Buffer.from(encoded, 'base64'), kind)
    return `data:image/png;base64,${clean.toString('base64')}`
  } catch {
    return null
  }
}
