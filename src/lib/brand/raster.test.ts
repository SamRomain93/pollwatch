import { crc32, deflateSync } from 'node:zlib'
import { expect, it } from 'vitest'

import { rasterDataUrl, validateRaster } from './raster'

const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
function chunk(type: string, data: Buffer) {
  const out = Buffer.alloc(data.length + 12)
  out.writeUInt32BE(data.length, 0)
  out.write(type, 4, 'ascii')
  data.copy(out, 8)
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length)
  return out
}
function png(width: number, height: number, scanlines = Buffer.from([0, 255, 0, 0, 255])) {
  const hdr = Buffer.alloc(13)
  hdr.writeUInt32BE(width, 0)
  hdr.writeUInt32BE(height, 4)
  hdr[8] = 8
  hdr[9] = 6
  return Buffer.concat([signature, chunk('IHDR', hdr), chunk('tEXt', Buffer.from('Author\0Private metadata')), chunk('IDAT', deflateSync(scanlines)), chunk('IEND', Buffer.alloc(0))])
}

it('renders canonical raster data without ancillary metadata', async () => {
  const fixture = new File([png(1, 1)], 'sample.png', { type: 'image/png' })
  const encoded = await validateRaster(fixture, 'logo')
  expect(encoded).toMatch(/^[A-Za-z0-9+/]+=*$/)
  expect(Buffer.from(encoded, 'base64').toString()).not.toContain('Private metadata')
  expect(rasterDataUrl(encoded, 'logo')).toBe(`data:image/png;base64,${encoded}`)
})

it('rejects disguised SVG, overlarge dimensions and bytes, invalid decoding, trailing data and corrupted CRC', async () => {
  const files = [Buffer.from('<svg onload="alert(1)"></svg>'), png(129, 1), png(1, 1, Buffer.alloc(400000)), Buffer.concat([png(1, 1), Buffer.from('<script>')]), Buffer.alloc(25000)]
  const corrupt = png(1, 1)
  corrupt[30] ^= 255
  files.push(corrupt)
  for (const bytes of files) {
    await expect(validateRaster(new File([bytes], 'test.png', { type: 'image/png' }), 'favicon')).rejects.toThrow()
  }
  expect(rasterDataUrl('data:image/svg+xml,abc', 'favicon')).toBeNull()
})
