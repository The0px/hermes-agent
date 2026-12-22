import type { ModelOptionsResult } from '@hermes/shared'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { atom } from 'nanostores'
import { useState } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { ModelPill } from '@/app/chat/composer/model-pill'
import { PRIMARY_SESSION_VIEW, type SessionView, SessionViewProvider } from '@/app/chat/session-view'
import { registry } from '@/contrib/registry'
import { I18nProvider } from '@/i18n'
import { MODEL_MENU_EFFORT_AREA as area, type ModelMenuEffortContext } from '@/sdk'
import { $modelPresets } from '@/store/model-presets'
import {
  $activeSessionId,
  $currentModel,
  $currentProvider,
  $selectedStoredSessionId,
  setCurrentReasoningEffort,
  setCurrentReasoningEffortWire
} from '@/store/session'

import { ModelMenuPanel } from './model-menu-panel'

const model = 'model-alpha'
const provider = 'example-provider'
const sessionId = 'effort-runtime'
const catalog: ModelOptionsResult = {
  model,
  provider,
  providers: [
    {
      capabilities: {
        [model]: { can_disable_reasoning: true, fast: false, reasoning: true, reasoning_efforts: ['low', 'high'] },
        'model-beta': { fast: false, reasoning: false }
      },
      models: [model, 'model-beta'],
      name: 'Example Provider',
      slug: provider
    }
  ]
}

const disposers: Array<() => void> = []

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
  $activeSessionId.set(null)
  $selectedStoredSessionId.set(null)
  $currentModel.set(model)
  $currentProvider.set(provider)
  setCurrentReasoningEffort('medium')
  setCurrentReasoningEffortWire('low')
  $modelPresets.set({})
})

afterEach(async () => {
  cleanup()
  disposers.splice(0).forEach(dispose => dispose())
  delete window.document.documentElement.dataset.hermesDesktopHost
  await new Promise(resolve => setTimeout(resolve, 0))
  vi.restoreAllMocks()
})

function mountPicker({
  runtimeId = null,
  options = catalog,
  view = PRIMARY_SESSION_VIEW
}: {
  runtimeId?: string | null
  options?: ModelOptionsResult
  view?: SessionView
} = {}) {
  $activeSessionId.set(runtimeId)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const onSelectModel = vi.fn()
  const request = vi.fn(async (method: string, _params?: Record<string, unknown>) =>
    method === 'model.options' ? options : {}
  )
  const requestGateway = <T,>(method: string, params?: Record<string, unknown>) => request(method, params) as Promise<T>

  render(
    <I18nProvider configClient={null} initialLocale="en">
      <QueryClientProvider client={client}>
        <SessionViewProvider value={view}>
          <ModelPill
            disabled={false}
            model={{
              canSwitch: true,
              model,
              provider,
              modelMenuContent: (
                <ModelMenuPanel
                  onSelectModel={onSelectModel}
                  ownerConnectionId="effort-owner"
                  profile="effort-profile"
                  requestGateway={requestGateway}
                />
              )
            }}
          />
        </SessionViewProvider>
      </QueryClientProvider>
    </I18nProvider>
  )

  fireEvent.keyDown(screen.getByTestId('model-pill'), { key: 'Enter' })

  return { onSelectModel, request }
}

it('renders an opt-in effort control over the native catalog without writing on preview', async () => {
  disposers.push(
    registry.register({
      area,
      data: {
        render: ({ choices, selected }: { choices: readonly { label: string; value: string }[]; selected: string }) => (
          <output aria-label="Custom effort">{`${choices.map(c => c.label).join(', ')} (${selected})`}</output>
        )
      },
      id: 'effort-demo'
    })
  )
  const { onSelectModel, request } = mountPicker()

  expect((await screen.findByLabelText('Custom effort')).textContent).toBe('Off, Low, High (low)')
  expect(screen.getByRole('textbox', { name: 'Search models' })).toBeTruthy()
  expect(onSelectModel).not.toHaveBeenCalled()
  expect(request.mock.calls.map(([method]) => method)).toEqual(['model.options'])
  expect($modelPresets.get()).toEqual({})

  fireEvent.click(await screen.findByText('Model Beta'))
  await waitFor(() => expect(onSelectModel).toHaveBeenCalledWith({ model: 'model-beta', provider, sessionId: null }))
})

it('gives custom controls keyboard access without letting their keys select a catalog model', async () => {
  function EffortSlider({ choices, selected }: ModelMenuEffortContext) {
    const [preview, setPreview] = useState(choices.findIndex(choice => choice.value === selected))

    return (
      <input
        aria-label="Effort slider"
        aria-valuetext={choices[preview]?.label}
        max={choices.length - 1}
        min={0}
        onChange={event => setPreview(event.currentTarget.valueAsNumber)}
        type="range"
        value={preview}
      />
    )
  }

  disposers.push(
    registry.register({
      area,
      data: { render: EffortSlider },
      id: 'effort-keyboard'
    })
  )
  const { onSelectModel, request } = mountPicker()
  const slider = await screen.findByRole('slider', { name: 'Effort slider' })
  const search = screen.getByRole('textbox', { name: 'Search models' })

  search.focus()
  fireEvent.keyDown(search, { key: 'Tab' })
  expect(slider.ownerDocument.activeElement).toBe(slider)
  fireEvent.keyDown(slider, { key: 'ArrowDown' })
  fireEvent.keyDown(slider, { key: 'Enter' })
  fireEvent.change(slider, { target: { value: '2' } })
  expect(slider.getAttribute('aria-valuetext')).toBe('High')
  expect(slider.ownerDocument.activeElement).toBe(slider)
  expect(onSelectModel).not.toHaveBeenCalled()
  expect(request.mock.calls.some(([method]) => method === 'config.set')).toBe(false)

  fireEvent.keyDown(slider, { key: 'Tab' })
  expect(search.ownerDocument.activeElement).toBe(search)
  fireEvent.keyDown(search, { key: 'Tab', shiftKey: true })
  expect(slider.ownerDocument.activeElement).toBe(slider)
  fireEvent.keyDown(slider, { key: 'Escape' })
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
})

it('keeps the native catalog usable when the effort renderer throws', async () => {
  const BrokenEffort = () => {
    throw new Error('test renderer failure')
  }

  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  disposers.push(registry.register({ area, data: { render: BrokenEffort }, id: 'broken-effort' }))

  const { onSelectModel } = mountPicker()

  fireEvent.click(await screen.findByText('Model Beta'))
  await waitFor(() => expect(onSelectModel).toHaveBeenCalledWith({ model: 'model-beta', provider, sessionId: null }))
})

it('commits only a changed, supported choice to the picker’s session', async () => {
  const results: boolean[] = []

  disposers.push(
    registry.register({
      area,
      data: {
        render: ({ setEffort }: ModelMenuEffortContext) => (
          <button
            onClick={() => results.push(...['low', 'medium', 'persistent', 'high', 'high'].map(setEffort))}
            type="button"
          >
            Commit effort
          </button>
        )
      },
      id: 'effort-action'
    })
  )
  const { onSelectModel, request } = mountPicker({ runtimeId: sessionId })

  fireEvent.click(await screen.findByRole('button', { name: 'Commit effort' }))
  expect(results).toEqual([false, false, false, true, false])
  await waitFor(() =>
    expect(request.mock.calls.filter(([method]) => method === 'config.set')).toEqual([
      ['config.set', { key: 'reasoning', session_id: sessionId, value: 'high' }]
    ])
  )
  expect(onSelectModel).not.toHaveBeenCalled()
  expect($modelPresets.get()).toEqual({ [`${provider}::${model}`]: { effort: 'high' } })
})

it('refuses retained actions after a model switch, menu close, or removal of the contribution', async () => {
  const retained: Array<(value: string) => boolean> = []
  const dispose = registry.register({
    area,
    data: {
      render: ({ setEffort }: ModelMenuEffortContext) => (
        <button onClick={() => retained.push(setEffort)} type="button">
          Retain action
        </button>
      )
    },
    id: 'retain-action'
  })

  disposers.push(dispose)
  const { request } = mountPicker({ runtimeId: sessionId })
  fireEvent.click(await screen.findByRole('button', { name: 'Retain action' }))

  act(() => {
    $currentModel.set('model-beta')
    expect(retained[0]?.('high')).toBe(false)
  })
  expect(screen.queryByRole('button', { name: 'Retain action' })).toBeNull()
  act(() => $currentModel.set(model))
  fireEvent.click(await screen.findByRole('button', { name: 'Retain action' }))

  fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
  expect(retained[1]?.('high')).toBe(false)

  fireEvent.keyDown(screen.getByTestId('model-pill'), { key: 'Enter' })
  fireEvent.click(await screen.findByRole('button', { name: 'Retain action' }))
  act(() => {
    dispose()
    expect(retained[2]?.('high')).toBe(false)
  })
  expect(screen.queryByRole('button', { name: 'Retain action' })).toBeNull()
  expect(screen.getByRole('textbox', { name: 'Search models' })).toBeTruthy()
  expect(request.mock.calls.some(([method]) => method === 'config.set')).toBe(false)
  expect($modelPresets.get()).toEqual({})
})

it('uses the tile’s provider capabilities and sends its effort edit to that tile, not the primary chat', async () => {
  const tileModel = 'tile-model'
  const tileProvider = 'tile-provider'
  const options: ModelOptionsResult = {
    ...catalog,
    providers: [
      ...(catalog.providers ?? []),
      {
        capabilities: {
          [tileModel]: {
            can_disable_reasoning: false,
            fast: false,
            persistent_reasoning: true,
            reasoning: true,
            reasoning_efforts: ['max', 'ultra', 'persistent']
          }
        },
        models: [tileModel],
        name: 'Tile provider',
        slug: tileProvider
      }
    ]
  }
  const view: SessionView = {
    ...PRIMARY_SESSION_VIEW,
    kind: 'tile',
    $model: atom(tileModel),
    $provider: atom(tileProvider),
    $runtimeId: atom('tile-runtime'),
    $storedId: atom('tile-stored'),
    $reasoningEffort: atom('ultra'),
    $reasoningEffortWire: atom('max')
  }

  disposers.push(
    registry.register({
      area,
      data: {
        render: ({ choices, model, provider, selected, setEffort }: ModelMenuEffortContext) => (
          <>
            <output aria-label="Tile effort">{`${provider}/${model}: ${choices.map(c => c.label).join(', ')} (${selected})`}</output>
            <button
              onClick={() => {
                expect(setEffort('none')).toBe(false)
                expect(setEffort('persistent')).toBe(true)
              }}
              type="button"
            >
              Apply persistent
            </button>
          </>
        )
      },
      id: 'tile-effort'
    })
  )
  const { request } = mountPicker({ runtimeId: sessionId, options, view })

  expect((await screen.findByLabelText('Tile effort')).textContent).toBe(
    'tile-provider/tile-model: Max, Ultra (sends Max on this route), Persistent (ultra)'
  )
  fireEvent.click(screen.getByRole('button', { name: 'Apply persistent' }))
  await waitFor(() =>
    expect(request.mock.calls.filter(([method]) => method === 'config.set')).toEqual([
      ['config.set', { key: 'reasoning', session_id: 'tile-runtime', value: 'persistent' }]
    ])
  )
  expect(PRIMARY_SESSION_VIEW.$reasoningEffort.get()).toBe('medium')
})

it('leaves the browser-hosted catalog untouched', async () => {
  window.document.documentElement.dataset.hermesDesktopHost = 'browser'
  const render = vi.fn(() => <span>Native effort control</span>)
  disposers.push(registry.register({ area, data: { render }, id: 'native-only' }))

  mountPicker()

  expect(await screen.findByText('Model Beta')).toBeTruthy()
  expect(render).not.toHaveBeenCalled()
})
