import { test, expect } from '@playwright/test'

test('each scenario loads into the main map and updates its advice', async ({ page }) => {
  await page.goto('/')
  const panel = page.getByRole('complementary', { name: 'Op scenarios' })
  const canvas = page.locator('#scout-map')
  const images = new Set<string>()
  for (const side of ['Attack', 'Defence']) {
    for (const phase of ['Barrier drop', 'Mid-round', 'Post-plant']) {
      const tile = panel.getByRole('button', { name: side + ' ' + phase })
      await tile.click()
      await expect(tile).toHaveAttribute('aria-pressed', 'true')
      await expect(page.getByRole('main')).toContainText(side + ' · ' + phase)
      await expect(panel.getByRole('heading', { name: 'Counter the ' + phase.toLowerCase() + ' Op' })).toBeVisible()
      await expect(canvas).toHaveAttribute('data-rendered', 'ascent')
      images.add(await canvas.evaluate((el: HTMLCanvasElement) => el.toDataURL()))
    }
  }
  expect(images.size).toBe(6)
  await panel.getByRole('button', { name: 'Hide scenarios' }).click()
  await expect(page.getByText('Op buys by round')).toBeVisible()
  await panel.getByRole('button', { name: 'Show scenarios' }).click()
  await expect(panel.locator('canvas')).toHaveCount(6)
})
