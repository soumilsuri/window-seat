import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { Item, Panel } from '../types'

const PANE = 'window-seat'
const COMMAND = 'window-seat-panel'
const panel = atom({ plugin: 'window-seat', key: 'panel' } as const, null, { shape: 'panel-1' })

/** The last review, kept beside the chat. It only reads what the program already saved. */
export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: COMMAND, description: 'Keep the last Window Seat review beside the chat' })
    return next(e)
  })

  on('command.run', { command: COMMAND }, async $ => {
    const { exitCode, stdout } = await $.process.run(['node', `${$.plugin.root}/src/cli.js`, 'panel'])
    if (exitCode !== 0) return { text: 'Nothing has been reviewed in this folder yet. Start with /window-seat:catchup' }
    const found = JSON.parse(stdout) as Panel
    await update($, panel, () => found)
    await $.ui.open({ id: PANE, title: 'Window Seat' })
    return { text: 'The last review is now beside the chat.' }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    const p = await read($, panel)
    if (!p) return <Text dimColor>Run /{COMMAND} to see the last review.</Text>
    const list = (title: string, items: Item[], none: string) => (
      <Box flexDirection="column">
        <Text bold>{items.length ? `${title} (${items.length})` : title}</Text>
        {items.length === 0 && <Text dimColor>{none}</Text>}
        {items.slice(0, 5).map(i => (
          <Text>
            {i.id}. {i.title} <Text dimColor>{i.kind}</Text>
          </Text>
        ))}
        {items.length > 5 && <Text dimColor>and {items.length - 5} more on the page</Text>}
      </Box>
    )
    return (
      <Box flexDirection="column" gap={1}>
        <Text>{p.summary}</Text>
        {list('Needs you', p.needsYou, p.note || 'Nothing here needs you.')}
        {list('Not finished', p.notFinished, p.note || 'Nothing on your list was left out.')}
        <Box flexDirection="column">
          <Text bold>Nobody checked</Text>
          {p.nobodyChecked.length === 0 && <Text dimColor>The reviewer named nothing. That isn't proof that everything works.</Text>}
          {p.nobodyChecked.slice(0, 5).map(t => (
            <Text>{t}</Text>
          ))}
        </Box>
        <Text dimColor>Hidden small choices: {p.hidden}. For proof: /window-seat:why with a number</Text>
      </Box>
    )
  })
}
