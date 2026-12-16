import { expect, test } from '@playwright/test'

test('hover reveals the share and clicking a hotspot opens related advice', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Hide scenarios' }).click()
  const spot = page.getByRole('button', { name: /^Zone,/ }).first()
  await spot.hover()
  await expect(spot.getByRole('tooltip')).toContainText('% of Op kills')
  await expect(spot.getByRole('tooltip')).toContainText('low sample')
  await spot.click()
  await expect(page.locator('.action.selected')).toBeInViewport()
  await page.getByRole('button', { name: /^Zone,/ }).nth(1).click()
  await expect(page.locator('.action.selected')).toContainText('Recon Bolt')
})

test('loads a player once from both the table and the profile teaser', async ({ page }) => {
  let requests = 0
  page.on('request', req => { if (req.url().includes('/data/players/')) requests++ })
  await page.goto('/')
  const button = page.getByRole('button', { name: /StarBound/ }).first()
  await button.click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('Op buy drivers')
  await expect(dialog).toContainText('League hotspots')
  await expect(dialog).toContainText('Op kill timing')
  await page.keyboard.press('Escape')
  await expect(button).toBeFocused()
  await page.getByRole('button', { name: 'Open profile' }).click()
  await expect(dialog).toContainText('StarBound')
  await dialog.getByRole('button', { name: 'Close profile' }).click()
  expect(requests).toBe(1)
})
