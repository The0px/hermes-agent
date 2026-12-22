import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { expect, type Locator, type Page, test } from '@playwright/test'

import { seedUiPreferences } from '../ui-preferences-seed'

import { composer, webappLaunchLink, withWebapp } from './harness'

const KEY = 'dock-new-chat-composer.v1'

function writeSettingsProbe(hermesHome: string) {
  const dir = path.join(hermesHome, 'desktop-plugins', 'composer-placement-probe')
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    path.join(dir, 'plugin.js'),
    `import { host, STATUSBAR_AREAS } from '@hermes/plugin-sdk'
import { useEffect, useState } from 'react'
import { jsx } from 'react/jsx-runtime'
const key = ${JSON.stringify(KEY)}
function Probe() {
  const [docked, setDocked] = useState(() => host.settings.get(key))
  useEffect(() => host.settings.subscribe(key, setDocked), [])
  return jsx('button', {
    type: 'button',
    'aria-pressed': docked,
    children: 'Toggle docking via SDK',
    // Change the preference without taking focus from the draft.
    onMouseDown: event => event.preventDefault(),
    onClick: () => host.settings.set(key, !docked)
  })
}
export default {
  id: 'composer-placement-probe',
  name: 'Composer placement probe',
  register(ctx) {
    ctx.register({ id: 'toggle', area: STATUSBAR_AREAS.right, render: () => jsx(Probe, {}) })
  }
}
`
  )
}

const activeDock = (page: Page) => page.locator('[data-chat-surface] [data-slot="composer-dock"]:visible')
const sdkToggle = (page: Page) => page.getByRole('button', { name: 'Toggle docking via SDK', exact: true })

// Read the actual position relative to the chat, not just React's data attribute.
const floorGap = (dock: Locator) =>
  dock.evaluate(el => {
    const stage = el.closest('[data-chat-surface]')!

    return stage.getBoundingClientRect().bottom - el.getBoundingClientRect().bottom
  })

test('new-chat docking persists through host.settings without remounting the native draft', async () => {
  await withWebapp('composer-placement', async (sandbox, _provider, browser) => {
    writeSettingsProbe(sandbox.hermesHome)
    seedUiPreferences(sandbox.hermesHome, { 'hermes.desktop.agentShell.v1': 'true' })
    const wide = { height: 900, width: 1440 }
    const page = await browser.newPage({ reducedMotion: 'reduce', viewport: wide })
    await page.goto(webappLaunchLink(sandbox))
    const input = composer(page)
    const dock = activeDock(page)
    const toggle = sdkToggle(page)
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')
    await expect(input).toHaveRole('textbox')
    await expect.poll(() => floorGap(dock)).toBeGreaterThan(100)
    await input.fill('Synthetic draft')
    const editor = await input.elementHandle()

    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(() => floorGap(dock)).toBeCloseTo(0)
    await expect(input).toBeFocused()
    await expect(input).toHaveText('Synthetic draft')
    expect(await input.evaluate((node, original) => node === original, editor)).toBe(true)

    // A brand-new browser context has no local copy: read the machine's saved preference.
    const preferences = path.join(sandbox.hermesHome, 'ui-preferences.json')
    await expect.poll(() => JSON.parse(readFileSync(preferences, 'utf8')).values[`hermes.desktop.${KEY}`]).toBe('true')
    const reopened = await browser.newPage({ viewport: wide })
    await reopened.goto(webappLaunchLink(sandbox))
    await expect(sdkToggle(reopened)).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(() => floorGap(activeDock(reopened))).toBeCloseTo(0)
    await reopened.close()

    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')
    await expect.poll(() => floorGap(dock)).toBeGreaterThan(100)
    await page.setViewportSize({ height: 500, width: 390 })
    await expect.poll(() => floorGap(dock)).toBeCloseTo(0)
    await expect(input).toBeFocused()
    await expect(input).toHaveText('Synthetic draft')

    await page.setViewportSize(wide)
    await expect.poll(() => floorGap(dock)).toBeGreaterThan(100)
    await input.press('Enter')
    await expect(page.getByText('Synthetic draft', { exact: true })).toBeVisible()
    await expect.poll(() => floorGap(dock)).toBeCloseTo(0)
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(() => floorGap(dock)).toBeCloseTo(0)
    await page.close()
  })
})
