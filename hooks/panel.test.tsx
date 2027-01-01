import { expect, test } from 'claude-code/testing'

const PANE = {
  plugin: 'window-seat', component: 'Pane', requestId: 'window-seat',
  props: { title: 'Window Seat', isFocused: false, bodyColumns: 40, placement: 'dock', scroll: { offset: 0, bodyRows: 20 }, view: {} },
} as const
const saved = {
  summary: 'You can pay by card.', needsYou: [{ id: '1', kind: 'Chosen for you', title: 'Emails are kept forever' }],
  notFinished: [], nobodyChecked: ['A real card payment'], hidden: 4, note: '',
}

test('the panel shows the last review on every surface', async ($, on) => {
  on('command.register', () => ({ value: { command: 'window-seat-panel' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: JSON.stringify(saved), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run({ command: 'window-seat-panel', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } })
  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /kept forever/ }))?.text).toContain('1. Emails are kept forever')
    expect((await ui.find({ type: 'Text', text: /real card/ }))?.text).toBe('A real card payment')
    await ui.unmount()
  }
})
