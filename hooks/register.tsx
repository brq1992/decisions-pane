import type { EngineInterface, Register } from 'claude-code'

import type { Board, Decided, Decision, Todo } from '../types'

const PANE = 'decisions'
const TITLE = '待你决定'
/** Where the board is looked for, relative to the session's working directory, first found wins. The `file` option goes first. */
const DEFAULT_FILES = ['.claude/decisions.json', 'decisions.json']
let files: string[] = DEFAULT_FILES
const POLL_MS = 3000

const CARD_ICONS = ['🍡', '🥟', '🍜', '🍢', '🧋', '🍙']
const CARD_COLORS = ['warning', 'claude', 'suggestion', 'permission', 'planMode']
const MOODS = ['🥺', '🙏', '👀', '🫡']

// What the pane draws. Module variables: a reload starts them over, and session.start reads the file again.
let current: Board | null = null
let failure: string | null = null
let sentFor: Record<string, string> = {}
let showDone: Record<string, boolean> = {}
/** The board file found this session, or null: a project opts in by having one. */
let found: string | null = null
/** The person turned the board off for this project (`/decisions off`), kept per project root on this computer. */
let isOff = false
let offKey = 'off:'

/** Where `/decisions init` writes a new board. */
const INIT_FILE = '.claude/decisions.json'
const EMPTY_BOARD = (date: string) =>
  JSON.stringify({ updated: date, title: '📋 待你决定', assistant: 'Claude', avatars: { Claude: '🤖' }, decide: [], todo: [], inProgress: [], decided: [] }, null, 2) + '\n'

/** What the model is told while the board is on for this project. */
const RULE = (file: string) => `# 待你决定板（decisions-pane）

这个项目用 decisions-pane 插件给用户显示要他拍板的事，数据在 \`${file}\`（JSON：decide / todo / inProgress / decided）。用户在面板上点按钮，会以用户身份发来「【待你决定 <id>｜<标题>】<选项>」。

- 每遇到要用户决定的问题，加进 \`decide\`：{ id, title, detail?, options: [{ key, label, detail? }], recommend?（推荐选项的 key）, why?, blocks?（不定会卡住什么） }。不要只在对话里问。
- 用户答了（包括按钮发来的消息），把它从 \`decide\` 移到 \`decided\`：{ date, text, by: "user" }。
- AI 自己面临选择时定下的事（技术口径、默认值、合入等）也记进 \`decided\`：by 写做决定的 AI 角色名，并加 why 写理由。用户要能分清自己定了什么、AI 定了什么。
- 要用户动手的事放 \`todo\`（{ id, title, detail?, path?, waiting? }），正在做的放 \`inProgress\`（{ who, what }）；状态变了就同步，并更新 \`updated\`（日期）。
- 改完这个文件就提交（只提交这个文件）。`

function parse(text: string): Board {
  const raw = JSON.parse(text)
  const list = (v: unknown) => (Array.isArray(v) ? v : [])
  return {
    updated: String(raw.updated ?? ''),
    title: typeof raw.title === 'string' ? raw.title : '📋 待你决定',
    assistant: typeof raw.assistant === 'string' ? raw.assistant : 'Claude',
    avatars: raw.avatars && typeof raw.avatars === 'object' ? raw.avatars : {},
    decide: list(raw.decide),
    todo: list(raw.todo),
    inProgress: list(raw.inProgress),
    decided: list(raw.decided),
  }
}

let lastText = ''
let known: string[] | null = null

type Loaded = { kind: 'same' } | { kind: 'missing' } | { kind: 'error'; message: string } | { kind: 'ok'; board: Board }

/** Reads the file; 'same' when it has not changed since the last read. Toasts new decisions, sets the status line. */
async function load($: EngineInterface): Promise<Loaded> {
  let text: string | null = null
  let at: string | null = null
  for (const file of files) {
    try {
      text = (await $.fs.read(file)) as string
      at = file
      break
    } catch {
      // try the next place
    }
  }
  found = at
  if (text === null) {
    if (lastText === '<missing>') return { kind: 'same' }
    lastText = '<missing>'
    known = null
    $.ui.status(undefined)
    return { kind: 'missing' }
  }
  if (text === lastText) return { kind: 'same' }
  lastText = text
  let next: Board
  try {
    next = parse(text)
  } catch (err) {
    return { kind: 'error', message: `decisions.json 读不出：${String(err)}` }
  }
  const ids = next.decide.map(d => d.id)
  if (known !== null) {
    const added = next.decide.filter(d => !known!.includes(d.id))
    if (added.length > 0) $.ui.toast(`待你决定新增：${added.map(d => d.title).join('；')}`)
  }
  known = ids
  $.ui.status(!isOff && ids.length > 0 ? `待你决定：${ids.length}` : undefined)
  return { kind: 'ok', board: next }
}

async function poll($: EngineInterface) {
  const got = await load($)
  if (got.kind === 'same') return
  if (got.kind === 'missing') {
    failure = null
    current = null
  } else if (got.kind === 'error') {
    failure = got.message
  } else {
    failure = null
    current = got.board
    const ids = got.board.decide.map(d => d.id)
    // A sent answer is kept only while its decision is still listed.
    sentFor = Object.fromEntries(Object.entries(sentFor).filter(([id]) => ids.includes(id)))
  }
  $.ui.invalidate('ui.render')
}

async function answer($: EngineInterface, d: Decision, text: string) {
  const body = text.trim()
  if (body === '') return
  // One answer per decision and text: repeated presses (or a press while the redraw is pending) send nothing more.
  if (sentFor[d.id] === body) {
    $.ui.toast(`📮 「${body}」已经送达过啦，${current?.assistant ?? 'Claude'} 处理完会移走～`)
    return
  }
  sentFor = { ...sentFor, [d.id]: body }
  $.ui.invalidate('ui.render')
  await $.prompt.submit({ text: `【待你决定 ${d.id}｜${d.title}】${body}`, asUser: true })
}

function toggleDone($: EngineInterface, group: string) {
  showDone = { ...showDone, [group]: !showDone[group] }
  $.ui.invalidate('ui.render')
}

export const register: Register = (on, options) => {
  const own = typeof options?.file === 'string' && options.file.trim() !== '' ? [options.file.trim()] : []
  files = [...own, ...DEFAULT_FILES]

  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'decisions', description: '「待你决定」面板：/decisions 打开，on / off 开关本项目，init 建板' })
    offKey = `off:${await $.session.root()}`
    isOff = (await $.store.get(offKey)) === true
    await poll($)
    $.clock.every(POLL_MS, () => void poll($))
    // Only a project that has a board, and has not been turned off, opens the pane by itself.
    if (found !== null && !isOff) void $.ui.open({ id: PANE, title: TITLE })
    return next(e)
  })

  on('command.run', { command: 'decisions' }, async ($, e) => {
    const arg = e.args.trim().toLowerCase()
    if (arg === 'off') {
      isOff = true
      await $.store.set(offKey, true)
      $.ui.status(undefined)
      $.ui.invalidate('ui.render')
      return { text: '🙈 本项目的待你决定板已关闭（只在这台电脑、只对你）：AI 不再收到维护它的规矩。/decisions on 重新打开。' }
    }
    if (arg === 'on') {
      isOff = false
      await $.store.delete(offKey)
      lastText = ''
      await poll($)
      await $.ui.open({ id: PANE, title: TITLE })
      return { text: found ? `🍲 本项目的待你决定板已打开，AI 会维护 ${found}。` : '🍲 已打开，但本项目还没有待办数据：/decisions init 建一个。' }
    }
    if (arg === 'init') {
      if (found) return { text: `📋 本项目已经有待办数据：${found}` }
      await $.fs.write(INIT_FILE, EMPTY_BOARD(new Date().toISOString().slice(0, 10)))
      lastText = ''
      await poll($)
      await $.ui.open({ id: PANE, title: TITLE })
      return { text: `🌱 已建 ${INIT_FILE}，提交它，本项目就启用待你决定板了（换电脑、装了插件的人也能用）。` }
    }
    if (arg !== '') return { text: '用法：/decisions（打开面板）、/decisions on、/decisions off、/decisions init' }
    await $.ui.open({ id: PANE, title: TITLE })
    return { text: '🍲 待办板来啦～' }
  })

  // The rule reaches the model only while this project has a board and the person has not turned it off.
  on('prompt.compose', async ($, e, next) => {
    const got = await next(e)
    if (isOff || found === null) return got
    return { sections: [...got.sections, { id: 'decisions-pane:rule', text: RULE(found), scope: 'session' as const }] }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Input } = $.ui.resolve(e)
    const b = current
    const who = b?.assistant ?? 'Claude'
    const whoAvatar = b?.avatars[who] ?? '🤖'
    const err = failure
    const s = sentFor
    const done = showDone

    const section = (icon: string, label: string, color: string, count?: number) => (
      <Box marginTop={1}>
        <Text bold color={color}>
          {icon} {label}
          {count !== undefined ? ` × ${count}` : ''}
        </Text>
      </Box>
    )

    const card = (d: Decision, i: number) => {
      const answered = s[d.id]
      return (
        <Box key={`d-${d.id}`} flexDirection="column" borderStyle="round" borderColor={answered ? 'success' : CARD_COLORS[i % CARD_COLORS.length]} paddingX={1} marginTop={1}>
          <Text bold>
            {CARD_ICONS[i % CARD_ICONS.length]} {d.id}. {d.title}
          </Text>
          {d.detail && <Text dimColor>💬 {d.detail}</Text>}
          {d.blocks && <Text dimColor>🚧 不定会卡住：{d.blocks}</Text>}
          {d.options.map(o => {
            const isPick = o.key === d.recommend
            return (
              <Box key={`o-${d.id}-${o.key}`} flexDirection="column" marginTop={1}>
                <Box gap={1}>
                  <Button
                    key={`b-${d.id}-${o.key}`}
                    label={isPick ? `👉 ${o.label} ⭐推荐` : `${o.label}`}
                    variant={isPick ? 'primary' : 'secondary'}
                    onPress={() => void answer($, d, o.label)}
                  />
                </Box>
                {o.detail && <Text dimColor>   ✨ {o.detail}</Text>}
              </Box>
            )
          })}
          {d.recommend && d.why && (
            <Box marginTop={1}>
              <Text color="suggestion">{whoAvatar} {who} 小声说：选「{d.recommend}」吧～{d.why}</Text>
            </Box>
          )}
          <Box marginTop={1}>
            <Input
              key={`i-${d.id}`}
              label="✏️ "
              placeholder="都不喜欢？在这里说说你的想法，回车就发～"
              submitLabel="发送 💌"
              onSubmit={value => void answer($, d, value)}
            />
          </Box>
          {answered && <Text color="success">📮 已送达：「{answered}」，{who} 正在处理中～</Text>}
        </Box>
      )
    }

    const todo = (t: Todo) => (
      <Box key={`t-${t.id}`} flexDirection="column" borderStyle="round" borderColor={t.waiting ? 'inactive' : 'suggestion'} paddingX={1} marginTop={1}>
        <Text bold dimColor={t.waiting}>
          {t.waiting ? '⏳' : '🎮'} {t.id}. {t.title}
          {t.waiting ? '（还在路上～）' : ''}
        </Text>
        {t.detail && <Text dimColor>{t.detail}</Text>}
        {t.path && (
          <Box flexDirection="column">
            <Text>📁 {t.path}</Text>
            <Box>
              <Button key={`cp-${t.id}`} label="📋 复制路径" onPress={press => void $.ui.copy({ text: t.path!, surface: press.surface })} />
            </Box>
          </Box>
        )}
        {t.doc && <Text dimColor>📖 清单：{t.doc}</Text>}
      </Box>
    )

    if (isOff)
      return (
        <Box flexDirection="column">
          <Text bold>🙈 本项目的待你决定板关着</Text>
          <Text dimColor>AI 不会维护它。输入 /decisions on 打开（只影响你、只在这台电脑）。</Text>
        </Box>
      )
    if (found === null)
      return (
        <Box flexDirection="column">
          <Text bold>🌱 本项目未启用待你决定板</Text>
          <Text dimColor>项目里有 .claude/decisions.json 才启用。输入 /decisions init 建一个空板，提交后跟着项目走。</Text>
        </Box>
      )
    if (err) return <Text color="error">😵 哎呀，{err}</Text>
    if (!b) return <Text dimColor>🐾 读取中…</Text>

    const n = b.decide.length
    const mine = b.decided.filter(x => x.by === 'user')
    const ai = b.decided.filter(x => typeof x.by === 'string' && x.by !== '' && x.by !== 'user')
    const unknown = b.decided.filter(x => !x.by)
    const doneGroup = (group: string, label: string, color: string, list: Decided[], line: (x: Decided) => string) =>
      list.length === 0 ? null : (
        <Box key={`g-${group}`} flexDirection="column">
          <Box marginTop={1} gap={1}>
            <Text bold color={color}>
              {label} × {list.length}
            </Text>
            <Button key={`toggle-${group}`} label={done[group] ? '🙈 收起' : '👀 展开'} onPress={() => void toggleDone($, group)} />
          </Box>
          {done[group] &&
            list.map((x, i) => (
              <Text key={`x-${group}-${i}`} dimColor>
                {'   '}
                {line(x)}
              </Text>
            ))}
        </Box>
      )
    return (
      <Box flexDirection="column">
        <Box borderStyle="round" borderColor="claude" paddingX={1} flexDirection="column">
          <Text bold color="claude">{b.title}</Text>
          <Text>{n > 0 ? `${MOODS[n % MOODS.length]} 老板～有 ${n} 件事等你拍板！` : '🎉 没有要你决定的事啦，去喝杯茶吧～'}</Text>
          <Text dimColor>🕐 更新于 {b.updated} · 点按钮就是回复 {b.assistant} 哦</Text>
        </Box>
        {section('🤔', '需要你拍板', 'warning', n)}
        {n === 0 ? <Text dimColor>   （空空的，好清爽～）</Text> : b.decide.map(card)}
        {b.todo.length > 0 && section('🛠️', '需要你动动手', 'suggestion', b.todo.length)}
        {b.todo.map(todo)}
        {b.inProgress.length > 0 && section('🏃', '大家在忙（不用你管）', 'claude')}
        {b.inProgress.map((p, i) => (
          <Text key={`p-${i}`}>
            {'   '}
            {b.avatars[p.who] ?? '🙂'} <Text bold>{p.who}</Text>：{p.what}
          </Text>
        ))}
        {doneGroup('mine', '✅ 你定的', 'success', mine, x => `🌟 ${x.date} ${x.text}`)}
        {doneGroup('ai', '🤖 AI 定的', 'suggestion', ai, x => `${b.avatars[x.by!] ?? '🤖'} ${x.date} ${x.by}：${x.text}${x.why ? `（理由：${x.why}）` : ''}`)}
        {doneGroup('unknown', '❔ 没写谁定的', 'inactive', unknown, x => `· ${x.date} ${x.text}`)}
      </Box>
    )
  })
}
