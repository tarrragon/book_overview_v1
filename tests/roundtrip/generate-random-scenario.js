#!/usr/bin/env node
/**
 * 產生 scenarios/notes-random.json：固定種子的隨機筆記，來回兩趟之後每一本的筆記都要一字不差
 *
 *   node tests/roundtrip/generate-random-scenario.js [--books 40] [--seed 20261203]
 *
 * 手寫的情境（notes-series-rules.json）驗規則；這一份驗「原樣保存」：文字裡的各種字元、空白、
 * 換行、空字串、很長的文字，以及有沒有時間。每一步都不編輯，所以每一次匯入都不該取代任何筆記。
 * 改了產生方式要重跑本檔，再到整合 repo 根目錄跑 make roundtrip 重產 golden。
 */

'use strict'

const fs = require('fs')
const path = require('path')

const args = process.argv.slice(2)
const option = (name, fallback) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 ? Number(args[i + 1]) : fallback
}
const BOOKS = option('books', 40)
const SEED = option('seed', 20261203)

/** mulberry32：同一個種子每次產生同一串數字 */
function random (seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6D2B79F5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const next = random(SEED)
const pick = (list) => list[Math.floor(next() * list.length)]

// 每一類都是曾經在別的程式裡被改掉、或容易被「整理」掉的字元
const PIECES = [
  '一般中文句子。', 'English words', '數字 0123456789', '全形ＡＢＣ１２３', '「引號」『雙引號』',
  '😀', '👨‍👩‍👧', '🇹🇼', 'é（組合字元 é）', 'עברית', 'العربية', '零寬​空格', '不斷行 空格',
  '\t', '  ', '\n', '\n\n', '\r\n', '\\反斜線\\', '"雙引號"', '<b>不是 HTML</b>', '&amp;', '%s %d', '$' + '{不是變數}',
  '　全形空格　'
]

function randomText () {
  const roll = next()
  if (roll < 0.06) return ''
  if (roll < 0.1) return '長文'.repeat(1000)
  if (roll < 0.16) return `  ${pick(PIECES)}  `
  const count = 1 + Math.floor(next() * 6)
  return Array.from({ length: count }, () => pick(PIECES)).join('')
}

function randomTime () {
  const roll = next()
  if (roll < 0.15) return undefined
  if (roll < 0.2) return '@now+2d'
  return `@now-${1 + Math.floor(next() * 400)}d`
}

const books = []
const expected = {}
for (let i = 1; i <= BOOKS; i++) {
  const id = `rr-${String(i).padStart(3, '0')}`
  const book = {
    id,
    title: `隨機 ${i}`,
    createdAt: '@now-500d',
    updatedAt: '@now-500d',
    tags: {
      author: [{ id: `author:作者${i % 5}`, name: `作者${i % 5}` }],
      platform: [{ id: 'platform-readmoo', name: 'readmoo' }]
    }
  }
  if (next() < 0.85) {
    const updatedAt = randomTime()
    book.notes = updatedAt ? { text: randomText(), updatedAt } : { text: randomText() }
    expected[id] = { text: book.notes.text, updatedAt: updatedAt || null, previous: null }
  } else {
    expected[id] = null
  }
  books.push(book)
}

const seed = {
  format: 'book-interchange-v1',
  formatVersion: '3.1.0',
  metadata: { sourceApp: 'book_overview_app', exportedAt: '@now-1d', totalBooks: books.length },
  books,
  tagTree: { ccl: [], custom: [] },
  series: []
}
const unchanged = { counts: { notesReplacedBooks: 0, notesReplacedSeries: 0 }, books: books.map((b) => b.id), bookNotes: expected }

const scenario = {
  id: 'notes-random',
  description: `固定種子（${SEED}）產生的 ${BOOKS} 本書的筆記，從 APP 到擴充功能來回兩趟，每一本的文字與時間都原樣保存；沒有編輯，所以沒有任何取代`,
  spec: 'book-interchange-v1.md §13.1（筆記原樣保存）；由 tests/roundtrip/generate-random-scenario.js 產生，不要手改',
  start: { ext: { books: [], notes: {}, series: [] } },
  steps: [
    { id: 'r01', side: 'app', do: 'import', inline: seed, expect: unchanged },
    { id: 'r02', side: 'app', do: 'export', out: 'R1' },
    { id: 'r03', side: 'ext', do: 'import', file: 'R1', mode: 'merge', expect: unchanged },
    { id: 'r04', side: 'ext', do: 'export', out: 'R2' },
    { id: 'r05', side: 'app', do: 'import', file: 'R2', duplicates: 'skip', expect: unchanged },
    { id: 'r06', side: 'app', do: 'export', out: 'R3' },
    { id: 'r07', side: 'ext', do: 'import', file: 'R3', mode: 'merge', expect: unchanged }
  ]
}

const out = path.join(__dirname, 'scenarios', 'notes-random.json')
fs.writeFileSync(out, JSON.stringify(scenario, null, 2) + '\n')
// eslint-disable-next-line no-console
console.log(`寫入 ${out}（${BOOKS} 本，種子 ${SEED}）`)
