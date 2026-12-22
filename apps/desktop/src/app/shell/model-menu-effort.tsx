import type { ModelOptionsResult, ReasoningEffort } from '@hermes/shared'
import { useStore } from '@nanostores/react'
import { type ComponentType, useLayoutEffect, useRef } from 'react'

import { useComposerVisible } from '@/app/chat/composer/visibility'
import { useSessionView } from '@/app/chat/session-view'
import { ErrorBoundary } from '@/components/error-boundary'
import { useContributions } from '@/contrib/react/use-contributions'
import { registry } from '@/contrib/registry'
import type { Contribution } from '@/contrib/types'
import { useI18n } from '@/i18n'
import { currentModelCapabilities, findCatalogProvider, persistentReasoningOffered } from '@/lib/model-options'
import { isBrowserHostedDesktop } from '@/lib/platform'
import { isThinkingEnabled, reasoningEffortClamp, resolveReasoningEffort } from '@/lib/reasoning-effort'

import type { ModelMenuController } from './model-catalog-menu'
import { checkedEffortChoice, declaredEffortChoices, effortChoiceLabel } from './model-edit-submenu'

export const MODEL_MENU_EFFORT_AREA = 'modelMenu.effort'

export interface ModelMenuEffortContext {
  readonly model: string
  readonly provider: string
  /** The active route's native choices, in native order, with Off first when allowed. */
  readonly choices: readonly { readonly value: ReasoningEffort | 'none'; readonly label: string }[]
  /** The choice the native radio would mark, or null when no choice matches. */
  readonly selected: ReasoningEffort | 'none' | null
  /** Apply a different offered choice through the native controller. True means dispatched, not confirmed. */
  readonly setEffort: (value: string) => boolean
}

/** A React component rendered above the native composer's model catalog. */
export interface ModelMenuEffortContribution {
  render: ComponentType<ModelMenuEffortContext>
}

interface ModelMenuEffortProps {
  catalog: ModelOptionsResult | undefined
  controller: ModelMenuController
  defaultEffort: string
}

function firstEffortContribution(contributions: readonly Contribution[]) {
  return contributions.find(c => typeof (c.data as ModelMenuEffortContribution | undefined)?.render === 'function')
}

export function useModelMenuEffortContribution() {
  const contributions = useContributions(MODEL_MENU_EFFORT_AREA)
  const visible = useComposerVisible()

  return visible && !isBrowserHostedDesktop() ? firstEffortContribution(contributions) : undefined
}

export function ModelMenuEffort({ contribution, ...props }: ModelMenuEffortProps & { contribution: Contribution }) {
  const key = registry.registrationKey(contribution)

  return (
    <ErrorBoundary fallback={() => null} key={key} label={`contrib:${MODEL_MENU_EFFORT_AREA}`}>
      <ActiveModelEffort {...props} contribution={contribution} registrationKey={key} />
    </ErrorBoundary>
  )
}

function ActiveModelEffort({
  catalog,
  controller,
  defaultEffort,
  contribution,
  registrationKey
}: ModelMenuEffortProps & {
  contribution: Contribution
  registrationKey: number | undefined
}) {
  const view = useSessionView()
  const runtimeId = useStore(view.$runtimeId)
  const storedId = useStore(view.$storedId)
  const { t } = useI18n()
  const { effort, effortPending, effortWire, model, provider } = controller.current
  const { render: Renderer } = contribution.data as ModelMenuEffortContribution
  const caps = currentModelCapabilities(catalog, provider, model)
  const providerRow = findCatalogProvider(catalog?.providers ?? [], provider)
  const levels = declaredEffortChoices(
    caps?.reasoning_efforts,
    persistentReasoningOffered(providerRow?.capabilities, model)
  )
  const canDisable = caps?.can_disable_reasoning !== false
  const knownSelection = model && provider && view.$model.get() === model && view.$provider.get() === provider
  const available = Boolean(catalog && knownSelection && !effortPending && caps?.reasoning !== false)
  const currentAction = useRef<ModelMenuEffortContext['setEffort'] | null>(null)

  const matchesActivePicker = () =>
    currentAction.current === setEffort &&
    registry.registrationKey(contribution) === registrationKey &&
    firstEffortContribution(registry.getArea(MODEL_MENU_EFFORT_AREA)) === contribution &&
    view.$runtimeId.get() === runtimeId &&
    view.$storedId.get() === storedId &&
    view.$model.get() === model &&
    view.$provider.get() === provider &&
    !view.$reasoningEffortPending.get()

  const setEffort = (value: string): boolean => {
    if (!matchesActivePicker() || !(value === 'none' ? canDisable : levels.some(level => level === value))) {
      return false
    }

    const current = view.$reasoningEffort.get()

    if (value === selectedEffort(current, view.$reasoningEffortWire.get(), defaultEffort, levels)) {
      return false
    }

    controller.setOptions({ effort: value }, { model, provider, isActive: true })

    return true
  }

  // Each committed render owns its own action; an old event handler must not
  // survive a new catalog, model, route, or renderer.
  useLayoutEffect(() => {
    currentAction.current = available ? setEffort : null

    return () => {
      currentAction.current = null
    }
  })

  if (!available) {
    return null
  }

  const clamp = reasoningEffortClamp(resolveReasoningEffort(effort, defaultEffort), effortWire)
  const choices: ModelMenuEffortContext['choices'] = [
    ...(canDisable ? [{ value: 'none' as const, label: t.common.off }] : []),
    ...levels.map(value => ({ value, label: effortChoiceLabel(t.shell.modelOptions, value, clamp) }))
  ]
  const checked = selectedEffort(effort, effortWire, defaultEffort, levels)
  const selected = choices.find(choice => choice.value === checked)?.value ?? null

  return <Renderer choices={choices} model={model} provider={provider} selected={selected} setEffort={setEffort} />
}

function selectedEffort(effort: string, wire: string | undefined, defaultEffort: string, levels: readonly string[]) {
  const value = resolveReasoningEffort(effort, defaultEffort)

  return isThinkingEnabled(effort, defaultEffort)
    ? checkedEffortChoice(value, reasoningEffortClamp(value, wire)?.wire, levels)
    : 'none'
}
