import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  BUILTIN_ENTRIES,
  parseCommand,
  formatCommand,
  hasValidCommand,
  contrastFg,
  isHexColor,
  resolveMachineEntries,
  enabledMenuAgents,
  resolveRunningProgram,
  resolveEntryProtocol,
  isCustomEntry,
  setBuiltinOverride,
  resetBuiltinOverride,
  upsertCustomEntry,
  deleteCustomEntry,
  copyCustomEntry,
  resetMachineConfig,
  machineCustomSummary,
} from '../mods/deck/lib/entries.js'

test('parseCommand splits shell-like commands respecting quotes and escapes', () => {
  assert.deepEqual(parseCommand('cc'), ['cc'])
  assert.deepEqual(parseCommand('  tclaude  --model opus  '), ['tclaude', '--model', 'opus'])
  assert.deepEqual(parseCommand('cc --prompt "hello world"'), ['cc', '--prompt', 'hello world'])
  assert.deepEqual(parseCommand("my-agent --tag 'a b' --path /tmp/a\\ b"), ['my-agent', '--tag', 'a b', '--path', '/tmp/a b'])
  assert.deepEqual(parseCommand('   '), [])
  assert.equal(hasValidCommand('""'), false)
  assert.equal(hasValidCommand("''"), false)
  assert.equal(hasValidCommand('cc'), true)
  assert.equal(isHexColor('#7c6cf2'), true)
  assert.equal(isHexColor('#fff'), false)
})

test('formatCommand quotes tokens with whitespace and round-trips parseCommand', () => {
  assert.equal(formatCommand(['claude']), 'claude')
  assert.equal(formatCommand(['codex', '--no-daemon']), 'codex --no-daemon')
  assert.equal(formatCommand(['cc', '--prompt', 'hello world']), 'cc "hello world"'.replace('cc ', 'cc --prompt '))
  assert.deepEqual(parseCommand(formatCommand(['my-cli', '--msg', 'a b c'])), ['my-cli', '--msg', 'a b c'])
})

test('contrastFg picks dark ink on bright tiles and white ink on dark tiles', () => {
  assert.equal(contrastFg('#e8eaed'), '#0a0b0d')
  assert.equal(contrastFg('#c8f25a'), '#0a0b0d')
  assert.equal(contrastFg('#1c1d21'), '#ffffff')
  assert.equal(contrastFg('#7c6cf2'), '#ffffff')
})

test('resolveMachineEntries exposes claude, codex, and antigravity using knownAgents detection', () => {
  const known = [
    { key: 'claude', name: 'Claude Code', icon: 'icons/claude.svg', tint: false, tile: '#1c1d21', color: '#ffffff', run: ['claude'], installed: true },
    { key: 'codex', name: 'Codex', icon: 'icons/codex.svg', tint: false, tile: '#1c1d21', color: '#ffffff', run: ['codex', '--no-daemon'], installed: true },
    { key: 'antigravity', name: 'Antigravity', icon: 'icons/antigravity.svg', tint: false, tile: '#1c1d21', color: '#ffffff', run: ['agy'], installed: false },
    { key: 'pi', name: 'Pi', icon: 'icons/pi.svg', tint: true, tile: '#1c1d21', color: '#ffffff', run: ['pi'], installed: true },
  ]
  const entries = resolveMachineEntries(null, known, {})
  assert.deepEqual(entries.map((e) => e.id), BUILTIN_ENTRIES.map((b) => b.key))
  assert.deepEqual(entries.map((e) => e.id), ['claude', 'codex', 'antigravity'])
  assert.equal(entries[0].enabled, true)
  assert.equal(entries[0].detected, true)
  assert.equal(entries[0].overridden, false)
  assert.deepEqual(entries[1].run, ['codex', '--no-daemon'])
  assert.equal(entries[1].command, 'codex --no-daemon')
  assert.equal(entries[2].detected, false)
  assert.equal(entries[2].enabled, false)
  assert.deepEqual(entries[2].run, ['agy'])
})

test('resolveMachineEntries applies per-machine command, name, and icon overrides independently', () => {
  const companyKnown = [
    { key: 'claude', name: 'Claude Code', icon: 'icons/claude.svg', tint: false, tile: '#1c1d21', color: '#ffffff', run: ['claude'], installed: false },
    { key: 'codex', name: 'Codex', icon: 'icons/codex.svg', tint: false, tile: '#1c1d21', color: '#ffffff', run: ['codex', '--no-daemon'], installed: true },
    { key: 'antigravity', name: 'Antigravity', icon: 'icons/antigravity.svg', tint: false, tile: '#1c1d21', color: '#ffffff', run: ['agy'], installed: false },
  ]
  const localKnown = [
    { key: 'claude', name: 'Claude Code', icon: 'icons/claude.svg', tint: false, tile: '#1c1d21', color: '#ffffff', run: ['claude'], installed: true },
    { key: 'codex', name: 'Codex', icon: 'icons/codex.svg', tint: false, tile: '#1c1d21', color: '#ffffff', run: ['codex', '--no-daemon'], installed: true },
    { key: 'antigravity', name: 'Antigravity', icon: 'icons/antigravity.svg', tint: false, tile: '#1c1d21', color: '#ffffff', run: ['agy'], installed: true },
  ]
  const cfg = {
    '': {
      builtins: { claude: { command: 'cc' } },
      custom: [
        { id: 'c1', name: 'OpenCode', command: 'opencode --fast', protocol: 'generic', icon: { kind: 'preset', preset: 'terminal', color: '#7c6cf2' }, enabled: true },
        { id: 'c2', name: 'Hidden', command: 'hidden-agent', protocol: 'generic', icon: { kind: 'text', text: 'H', color: '#2c3138' }, enabled: false },
      ],
    },
    company: {
      builtins: {
        claude: { command: 'tclaude', name: 'Claude (Company)', icon: { kind: 'text', text: 'TC', color: '#e5a93c' } },
        codex: { enabled: false },
      },
      custom: [],
    },
  }

  const localMenu = enabledMenuAgents(null, localKnown, cfg)
  assert.deepEqual(localMenu.map((e) => [e.id, e.name, e.run, e.protocol]), [
    ['claude', 'Claude Code', ['cc'], 'claude'],
    ['codex', 'Codex', ['codex', '--no-daemon'], 'codex'],
    ['antigravity', 'Antigravity', ['agy'], 'antigravity'],
    ['c1', 'OpenCode', ['opencode', '--fast'], 'generic'],
  ])
  assert.equal(localMenu[0].commandOverridden, true)
  assert.equal(localMenu[0].overridden, true)

  // On company: claude wasn't installed, but overriding command to tclaude auto-enables it; codex is disabled.
  const companyMenu = enabledMenuAgents('company', companyKnown, cfg)
  assert.deepEqual(companyMenu.map((e) => [e.id, e.name, e.run]), [
    ['claude', 'Claude (Company)', ['tclaude']],
  ])
  assert.deepEqual(companyMenu[0].iconSpec, { kind: 'text', text: 'TC', color: '#e5a93c' })
})

test('resolveRunningProgram applies customized icon and name to matching live agents on that machine', () => {
  const cfg = {
    company: {
      builtins: {
        claude: { name: 'Claude (Company)', command: 'tclaude', icon: { kind: 'text', text: 'TC', color: '#e5a93c' } },
      },
      custom: [],
    },
  }
  const baseProg = { key: 'claude', name: 'Claude Code', icon: 'icons/claude.svg', tint: false, tile: '#1c1d21', color: '#ffffff' }

  const onCompany = resolveRunningProgram('company', baseProg, 'claude-code', cfg)
  assert.equal(onCompany.name, 'Claude (Company)')
  assert.deepEqual(onCompany.iconSpec, { kind: 'text', text: 'TC', color: '#e5a93c' })

  // Local machine has no override: original program stays untouched.
  const onLocal = resolveRunningProgram(null, baseProg, 'claude-code', cfg)
  assert.equal(onLocal.name, 'Claude Code')
  assert.equal(onLocal.iconSpec, undefined)
})

test('resolveRunningProgram and resolveEntryProtocol match custom entries by argv before built-in overrides', () => {
  const cfg = {
    '': {
      builtins: {
        claude: { command: 'cc', name: 'Local CC', icon: { kind: 'text', text: 'CC', color: '#d97757' } },
      },
      custom: [
        {
          id: 'c-work',
          name: 'Work Claude',
          command: 'wclaude --profile work',
          protocol: 'claude',
          icon: { kind: 'text', text: 'WC', color: '#5ab0ff' },
          enabled: true,
        },
        {
          id: 'c-oc',
          name: 'OpenCode',
          command: 'opencode',
          protocol: 'generic',
          icon: { kind: 'preset', preset: 'terminal', color: '#7c6cf2' },
          enabled: true,
        },
      ],
    },
  }
  const claudeProg = { key: 'claude', name: 'Claude Code', icon: 'icons/claude.svg', tint: false, tile: '#1c1d21', color: '#ffffff' }
  const work = resolveRunningProgram(null, claudeProg, 'claude-code', cfg, ['wclaude', '--profile', 'work'])
  assert.equal(work.name, 'Work Claude')
  assert.deepEqual(work.iconSpec, { kind: 'text', text: 'WC', color: '#5ab0ff' })

  const plain = resolveRunningProgram(null, claudeProg, 'claude-code', cfg, ['cc'])
  assert.equal(plain.name, 'Local CC')

  const ocProg = { key: 'program', name: 'opencode', icon: null, tint: false, tile: null, color: null }
  const oc = resolveRunningProgram(null, ocProg, null, cfg, ['opencode'])
  assert.equal(oc.name, 'OpenCode')
  assert.deepEqual(oc.iconSpec, { kind: 'preset', preset: 'terminal', color: '#7c6cf2' })

  assert.equal(resolveEntryProtocol(null, ['wclaude', '--profile', 'work'], cfg), 'claude')
  assert.equal(resolveEntryProtocol(null, ['opencode'], cfg), null)
})

// Custom entries always run in CLI Mode: Deck settings' Chat Mode is for the built-in agents only.
test('isCustomEntry tells a custom entry’s agent by its argv, whatever its protocol', () => {
  const cfg = { '': { custom: [{ id: 'c-1', command: 'wclaude --profile work', protocol: 'claude' }, { id: 'c-2', command: 'cc-lite', protocol: 'generic' }] } }
  assert.equal(isCustomEntry(null, ['wclaude', '--profile', 'work', '--resume', 'x'], cfg), true)
  assert.equal(isCustomEntry(null, ['cc-lite'], cfg), true)
  assert.equal(isCustomEntry(null, ['claude'], cfg), false)
  assert.equal(isCustomEntry('mac-mini', ['cc-lite'], cfg), false)
  assert.equal(isCustomEntry(null, null, cfg), false)
})

test('setBuiltinOverride strips null/undefined fields and clears empty override entries', () => {
  const s1 = setBuiltinOverride({}, null, 'codex', { command: undefined, name: 'My Codex', icon: null })
  assert.equal('command' in s1[''].builtins.codex, false)
  assert.equal(s1[''].builtins.codex.name, 'My Codex')

  const s2 = setBuiltinOverride(s1, null, 'codex', { name: undefined })
  assert.equal(s2[''].builtins.codex, undefined)
})

test('setBuiltinOverride and resetBuiltinOverride isolate machines and clear overrides cleanly', () => {
  const s0 = {}
  const s1 = setBuiltinOverride(s0, null, 'claude', { command: 'cc' })
  const s2 = setBuiltinOverride(s1, 'company', 'claude', { command: 'tclaude', name: 'Company Claude' })

  assert.equal(s0[''], undefined)
  assert.equal(s2[''].builtins.claude.command, 'cc')
  assert.equal(s2.company.builtins.claude.command, 'tclaude')
  assert.equal(s2.company.builtins.claude.name, 'Company Claude')

  const s3 = resetBuiltinOverride(s2, 'company', 'claude')
  assert.equal(s3.company.builtins.claude, undefined)
  assert.equal(s3[''].builtins.claude.command, 'cc')
})

test('upsertCustomEntry, deleteCustomEntry, copyCustomEntry, and resetMachineConfig manage custom entries immutably', () => {
  const entry = {
    id: 'custom-1',
    name: 'OpenCode',
    command: 'opencode',
    protocol: 'generic',
    icon: { kind: 'preset', preset: 'terminal', color: '#7c6cf2' },
    enabled: true,
  }
  const s1 = upsertCustomEntry({}, null, entry)
  assert.equal(s1[''].custom.length, 1)
  assert.equal(s1[''].custom[0].name, 'OpenCode')

  const s2 = upsertCustomEntry(s1, null, { ...entry, name: 'OpenCode Fast', command: 'opencode --fast' })
  assert.equal(s2[''].custom.length, 1)
  assert.equal(s2[''].custom[0].command, 'opencode --fast')

  const s3 = copyCustomEntry(s2, s2[''].custom[0], 'company', () => 'custom-copy')
  assert.equal(s3.company.custom.length, 1)
  assert.equal(s3.company.custom[0].id, 'custom-copy')
  assert.equal(s3.company.custom[0].command, 'opencode --fast')
  assert.notEqual(s3.company.custom[0].id, s3[''].custom[0].id)

  const s4 = deleteCustomEntry(s3, null, 'custom-1')
  assert.equal(s4[''].custom.length, 0)
  assert.equal(s4.company.custom.length, 1)

  const s5 = resetMachineConfig(s4, 'company')
  assert.deepEqual(s5.company, { builtins: {}, custom: [] })
})

test('machineCustomSummary counts overrides, custom entries, and active entries per machine', () => {
  const known = [
    { key: 'claude', name: 'Claude Code', run: ['claude'], installed: true },
    { key: 'codex', name: 'Codex', run: ['codex'], installed: true },
    { key: 'antigravity', name: 'Antigravity', run: ['agy'], installed: false },
  ]
  const cfg = upsertCustomEntry(
    setBuiltinOverride({}, null, 'claude', { command: 'cc' }),
    null,
    { id: 'c1', name: 'Aider', command: 'aider', protocol: 'generic', icon: { kind: 'text', text: 'A', color: '#5ab0ff' }, enabled: true },
  )
  const sum = machineCustomSummary(null, known, cfg)
  assert.deepEqual(sum, { overrides: 1, custom: 1, active: 3, customized: true })

  const untouched = machineCustomSummary('devbox', known, cfg)
  assert.deepEqual(untouched, { overrides: 0, custom: 0, active: 2, customized: false })
})
