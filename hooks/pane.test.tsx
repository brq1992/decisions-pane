import { expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

type Engine = Parameters<TestBody>[0]
type On = Parameters<TestBody>[1]

const BOARD = JSON.stringify({
  updated: '2026-11-09',
  decide: [
    {
      id: '1',
      title: '拆不拆',
      options: [
        { key: '拆', label: '拆成两段' },
        { key: '不拆', label: '不拆' },
      ],
      recommend: '拆',
      why: '先能玩',
    },
  ],
  todo: [{ id: 'A', title: '演示', path: 'D:/x.exe' }],
  inProgress: [{ who: 'Ann', what: '小修' }],
  decided: [
    { date: '2026-11-09', text: '英文', by: 'user' },
    { date: '2026-11-09', text: '先合入', by: 'Musk', why: '验收过了' },
  ],
})

const PANE = {
  plugin: 'decisions-pane',
  component: 'Pane',
  requestId: 'decisions',
  props: {
    title: '待你决定',
    isFocused: false,
    bodyColumns: 60,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

test('cards draw and a press sends the answer', async ($, on) => {
  const submitted: string[] = []
  on('command.register', () => ({ value: { command: 'decisions' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('fs.read', () => ({ value: BOARD }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.invalidate', () => ({ value: undefined }))
  on('clock.every', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.root', () => ({ value: '/proj' }))
  on('store.get', () => ({ value: undefined }))
  on('prompt.submit', (_, e) => {
    submitted.push(e.text)
    return { text: e.text }
  })

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /拆不拆/ }))?.text).toContain('拆不拆')
    expect((await ui.find({ type: 'Text', text: /Ann/ })) !== undefined).toBe(true)
    expect((await ui.find({ type: 'Text', text: /你定的 × 1/ })) !== undefined).toBe(true)
    expect((await ui.find({ type: 'Text', text: /AI 定的 × 1/ })) !== undefined).toBe(true)
    await ui.unmount()
  }

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'b-1-拆' })
  await ui.press({ key: 'b-1-拆' })
  expect(submitted.length).toBe(1)
  expect(submitted[0]).toBe('【待你决定 1｜拆不拆】拆成两段')
  await ui.unmount()
  // The stubbed ui.invalidate redraws nothing: mount again to see the next drawing.
  const again = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await again.find({ type: 'Text', text: /已送达/ }))?.text).toContain('拆成两段')
  await again.unmount()
})

/** Stubs the engine for a session whose board file holds `board` (null: no file), with a store kept in `store`. */
function engine(on: On, board: string | null, store: Record<string, unknown>, written: string[]) {
  on('command.register', () => ({ value: { command: 'decisions' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('fs.read', () => {
    if (board === null) throw new Error('ENOENT')
    return { value: board }
  })
  on('fs.write', (_, e) => {
    written.push(e.path)
    board = e.text
    return { value: undefined }
  })
  on('ui.status', () => ({ value: undefined }))
  on('ui.invalidate', () => ({ value: undefined }))
  on('clock.every', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.root', () => ({ value: '/proj' }))
  on('store.get', (_, e) => ({ value: store[e.key] }))
  on('store.set', (_, e) => ((store[e.key] = e.value), { value: undefined }))
  on('store.delete', (_, e) => (delete store[e.key], { value: undefined }))
  on('prompt.compose', () => ({ sections: [{ id: 'intro', text: 'base', scope: 'shared' as const }] }))
}

/** Runs /decisions with `args` as the person typing it would. */
const run = ($: Engine, args: string) =>
  $.command.run({ command: 'decisions', args, origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } })

const ruleIn = async ($: Engine) =>
  (await $.prompt.compose({ model: 'm', promptModel: 'm', surfaces: ['desktop'], tools: [], outputStyle: null, traits: [] })).sections.some(x => x.id === 'decisions-pane:rule')

test('the rule reaches the model only while the project has a board and it is on', async ($, on) => {
  const store: Record<string, unknown> = {}
  engine(on, BOARD, store, [])
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  expect(await ruleIn($)).toBe(true)

  await run($, 'off')
  expect(store['off:/proj']).toBe(true)
  expect(await ruleIn($)).toBe(false)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /关着/ })) !== undefined).toBe(true)
  await ui.unmount()

  await run($, 'on')
  expect(store['off:/proj']).toBe(undefined)
  expect(await ruleIn($)).toBe(true)
})

test('a project without a board gets no rule, says how to start one, and init starts it', async ($, on) => {
  const written: string[] = []
  engine(on, null, {}, written)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  expect(await ruleIn($)).toBe(false)
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /未启用/ })) !== undefined).toBe(true)
    await ui.unmount()
  }

  await run($, 'init')
  expect(written.length).toBe(1)
  // The engine hands the hook the path resolved against the session's directory.
  expect((written[0] ?? '').split('\\').join('/').endsWith('/.claude/decisions.json')).toBe(true)
  expect(await ruleIn($)).toBe(true)
})
