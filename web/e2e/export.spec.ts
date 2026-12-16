import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'

for (const format of ['png', 'pdf']) {
  test(`exports the selected map and phase as ${format}`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/?map=bind&side=attack&scenario=post_plant', { waitUntil: 'domcontentloaded' })
    await expect(page.locator('#scout-map')).toHaveAttribute('data-rendered', 'bind')
    await page.getByRole('button', { name: 'Export report' }).click()
    const pending = page.waitForEvent('download')
    await page.getByText(`Download ${format.toUpperCase()}`).click()
    const download = await pending
    expect(download.suggestedFilename()).toContain(`bind-attack-post_plant.${format}`)
    const file = await readFile(await download.path())

    if (format === 'png') {
      expect(file.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
      expect(file.readUInt32BE(16)).toBe(1440)
      expect(file.readUInt32BE(20)).toBe(900)
      expect(file.subarray(-8, -4).toString()).toBe('IEND')
      return
    }

    const pdf = file.toString('latin1')
    expect(pdf).toMatch(/^%PDF-/)
    expect(pdf).toContain('/Count 1')
    expect(pdf).toContain('/Filter /DCTDecode')
    const start = Number(pdf.match(/startxref\n(\d+)\n%%EOF/)?.[1])
    const xref = pdf.slice(start).split('\n')
    expect(xref[0]).toBe('xref')
    xref.slice(3, 8).forEach((entry, i) => {
      expect(pdf.slice(parseInt(entry, 10))).toMatch(new RegExp(`^${i + 1} 0 obj`))
    })
  })
}
