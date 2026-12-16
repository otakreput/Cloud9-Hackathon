import { test, expect } from '@playwright/test'

test('loads and shares the selected map, side, opponent and phase', async ({ page }) => {
  await page.goto('/')
  const canvas = page.locator('#scout-map')
  await expect(canvas).toHaveAttribute('data-rendered', 'ascent')
  const image = () => canvas.evaluate((c: HTMLCanvasElement) => c.toDataURL())
  const first = await image()
  await page.getByRole('button', { name: 'Bind', exact: true }).click()
  await expect(canvas).toHaveAttribute('data-rendered', 'bind')
  await expect(page).toHaveURL(/map=bind/)
  await page.getByRole('group', { name: 'Side' }).getByText('Attack').click()
  await expect(page).toHaveURL(/side=attack/)
  await page.keyboard.press('6')
  await expect(page).toHaveURL(/side=defence.*scenario=post_plant/)
  await expect(page.getByRole('main')).toContainText('Post-plant')
  await expect(canvas).toHaveAttribute('data-rendered', 'bind')
  expect((await image()) === first).toBe(false)
  await page.getByRole('button', { name: /Opponent,/ }).click()
  await page.getByRole('searchbox').fill('Cloud9')
  await page.getByRole('button', { name: 'Cloud9', exact: true }).click()
  await expect(page).toHaveURL(/team=79/)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Bind' })).toBeVisible()
  await page.keyboard.press('a')
  await expect(page).toHaveURL(/side=attack/)
  await page.keyboard.press('d')
  await expect(page).toHaveURL(/side=defence/)
})

test('a missing indexed team file keeps the league map usable', async ({ page }) => {
  await page.route('**/data/teams/55259.json', route => route.fulfill({ status: 404 }))
  await page.goto('/')
  await expect(page.getByRole('main')).toContainText('League data')
  await expect(page.locator('#scout-map')).toHaveAttribute('data-rendered', 'ascent')
  await expect(page.getByRole('button', { name: 'Defence Barrier drop' })).toBeEnabled()
})

test('uses a published circuit and season when both slices exist', async ({ page }) => {
  await page.route('**/data/index.json', async route => {
    const response = await route.fetch()
    const data = await response.json()
    await route.fulfill({ json: { ...data, slices: ['all_all', 'gc_all', 'gc_2025'] } })
  })
  await page.route('**/data/maps/ascent.json', async route => {
    const response = await route.fetch()
    const data = await response.json()
    data.slices.gc_all = data.slices.all_all
    data.slices.gc_2025 = data.slices.all_all
    await route.fulfill({ json: data })
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'GC', exact: true }).click()
  await page.getByRole('button', { name: '2025', exact: true }).click()
  await expect(page).toHaveURL(/circuit=gc&season=2025/)
  await expect(page.getByRole('button', { name: '2026' })).toBeDisabled()
})
