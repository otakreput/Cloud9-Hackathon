import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'

const simulation = JSON.parse(readFileSync('../outputs/sample_monte_carlo.json', 'utf8'))

async function builder(page: Page, query = '') {
  await page.goto('/?map=ascent&scenario=post_plant' + query)
  await page.getByRole('button', { name: 'Simulator' }).click()
  await expect(page.locator('#scout-map')).toHaveAttribute('data-rendered', 'ascent')
  return page.getByRole('button', { name: 'Run simulation' })
}

test('simulates a round, updates the map and preserves edits', async ({ page }) => {
  await page.route('**/simulate-round', route => {
    const round = route.request().postDataJSON()
    const players = round.players.map((player: { player_name: string; agent: string }, i: number) => ({
      ...player,
      op_probability: simulation.empirical_player_op_freq[i],
      top_drivers: [{ feature: 'num__agent_op_rate_prior', shap: 0.23 }],
    }))
    return route.fulfill({ json: { players, simulation } })
  })
  const run = await builder(page)
  const canvas = () => page.locator('#scout-map').evaluate((c: HTMLCanvasElement) => c.toDataURL())
  const saved = await canvas()
  await page.getByLabel('Player name 1').fill('Scout')
  await page.getByLabel('Credits 1').fill('5600')
  const request = page.waitForRequest('**/simulate-round')
  await run.click()
  const posted = (await request).postDataJSON()
  expect(posted).toMatchObject({ map: 'ascent', side: 'defender', n_draws: 1000 })
  expect(posted.players).toHaveLength(5)
  expect(posted.players[0]).toMatchObject({ player_name: 'Scout', money_pre_buy: 5600 })
  const sim = page.locator('.sim')
  await expect(sim).toContainText('63.9%')
  await expect(sim).toContainText('0.69')
  await expect(sim).toContainText('61.7%')
  await expect(sim).toContainText('Agent’s Op rate')
  await expect.poll(async () => (await canvas()) !== saved).toBe(true)
  await sim.getByRole('button', { name: 'Edit round' }).click()
  await expect(page.getByLabel('Credits 1')).toHaveValue('5600')
})

test('uses saved barrier-drop data on the selected side when offline', async ({ page }) => {
  await page.route('**/simulate-round', route => route.abort())
  const run = await builder(page, '&side=attack')
  const request = page.waitForRequest('**/simulate-round')
  await run.click()
  expect((await request).postDataJSON().side).toBe('attacker')
  await expect(page.locator('.sim')).toContainText('Model server waking up')
  await expect(page.getByRole('main')).toContainText(/saved data/i)
  await expect(page.getByRole('main')).toContainText(/barrier[ -]drop/i)
  await expect(page.getByRole('main')).toContainText(/attack/i)
})

test('stops waiting for the model server after eight seconds', async ({ page }) => {
  await page.route('**/simulate-round', () => { /* Leave the request pending. */ })
  const run = await builder(page)
  await run.click()
  await expect(page.locator('.sim')).toContainText('Model server waking up', { timeout: 12000 })
  await expect(page.getByRole('button', { name: 'Retry simulation' })).toBeEnabled()
})

test('rejects malformed forecasts and leaves the form editable', async ({ page }) => {
  await page.route('**/simulate-round', route => route.fulfill({
    json: { players: [{ player_name: 'Scout', op_probability: 'unknown' }], simulation },
  }))
  const run = await builder(page)
  await run.click()
  await expect(page.locator('.sim').getByRole('alert')).toContainText('Couldn’t read the forecast')
  await expect(run).toBeEnabled()
})
