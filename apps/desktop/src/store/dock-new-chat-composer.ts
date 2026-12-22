import { Codecs, persistentAtom } from '@/lib/persisted'

/** Leave the native responsive landing in charge unless the user chooses the bottom dock. */
export const $dockNewChatComposer = persistentAtom('hermes.desktop.dock-new-chat-composer.v1', false, Codecs.bool)

export function setDockNewChatComposer(docked: boolean): void {
  $dockNewChatComposer.set(docked)
}
