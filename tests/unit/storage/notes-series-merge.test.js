/**
 * 書的筆記與套書的匯入合併規則（純函式）
 *
 * 契約：docs/spec/notes-and-series.md FR-3；book-overview/docs/spec/book-interchange-v1.md §13.3、§14
 * 規則跟 APP 的 BookNotes.mergeIncoming、BookSeries.keyOf 相同（APP 的對應測試：
 * test/unit/domains/library/value_objects/book_notes_test.dart）
 */
const {
  readNotesField,
  mergeIncomingNotes,
  mergeBookNotes,
  replaceBookNotes,
  seriesKeyOf,
  readIncomingSeries,
  mergeSeries,
  replaceSeries
} = require('src/storage/notes-series-merge')

const T1 = '2026-11-01T00:00:00.000Z'
const T2 = '2026-11-20T00:00:00.000Z'
const T3 = '2026-11-25T00:00:00.000Z'
const NOW = '2026-12-03T00:00:00.000Z'
const FAR_FUTURE = '2026-12-05T00:00:00.000Z'

describe('readNotesField：讀檔案的 notes（§13.1）', () => {
  test('物件照原樣讀；文字不去空白', () => {
    expect(readNotesField({ text: ' 甲\n乙 ', updatedAt: T1 })).toEqual({ text: ' 甲\n乙 ', updatedAt: T1 })
  })

  test('空字串是清空過，照樣讀；沒有時間時省略', () => {
    expect(readNotesField({ text: '' })).toEqual({ text: '' })
  })

  test('格式不對：當成沒有筆記並回報', () => {
    const warn = jest.fn()
    expect(readNotesField({ text: 3 }, { warn })).toBeNull()
    expect(readNotesField('字串', { warn })).toBeNull()
    expect(warn).toHaveBeenCalledTimes(2)
  })

  test('舊位置的套書筆記是字串：當成沒有時間的筆記（§14.3）', () => {
    expect(readNotesField('缺第 7 集', { allowLegacyString: true })).toEqual({ text: '缺第 7 集' })
  })

  test('沒有 notes：null，不回報', () => {
    const warn = jest.fn()
    expect(readNotesField(undefined, { warn })).toBeNull()
    expect(warn).not.toHaveBeenCalled()
  })
})

describe('mergeIncomingNotes：G 規則（§13.3）', () => {
  test('檔案較新：取代，本機的成為前一版', () => {
    const out = mergeIncomingNotes({
      local: { text: '本機', updatedAt: T1 },
      incoming: { text: '檔案', updatedAt: T2 },
      now: NOW
    })
    expect(out).toEqual({
      notes: { text: '檔案', updatedAt: T2, previous: { text: '本機', updatedAt: T1, replacedAt: NOW } },
      changed: true,
      replaced: true
    })
  })

  test('本機較新、時間相同、檔案沒有時間：本機留著', () => {
    const local = { text: '本機', updatedAt: T2 }
    for (const incoming of [{ text: '檔案', updatedAt: T1 }, { text: '檔案', updatedAt: T2 }, { text: '檔案' }]) {
      expect(mergeIncomingNotes({ local, incoming, now: NOW })).toEqual({ notes: local, changed: false, replaced: false })
    }
  })

  test('本機沒有時間：檔案有時間就取代', () => {
    expect(mergeIncomingNotes({ local: { text: '本機' }, incoming: { text: '檔案', updatedAt: T1 }, now: NOW }).replaced).toBe(true)
  })

  test('時間晚於匯入當下超過一天：視為最舊', () => {
    const out = mergeIncomingNotes({ local: { text: '本機', updatedAt: T1 }, incoming: { text: '檔案', updatedAt: FAR_FUTURE }, now: NOW })
    expect(out.replaced).toBe(false)
  })

  test('文字相同：不變；本機沒有筆記：用檔案的、不算取代', () => {
    expect(mergeIncomingNotes({ local: { text: '同', updatedAt: T1 }, incoming: { text: '同', updatedAt: T2 }, now: NOW }).changed).toBe(false)
    expect(mergeIncomingNotes({ local: null, incoming: { text: '檔案', updatedAt: T1 }, now: NOW }))
      .toEqual({ notes: { text: '檔案', updatedAt: T1 }, changed: true, replaced: false })
  })
})

describe('mergeBookNotes：合併模式', () => {
  test('同一次匯入取代同一本兩次：照最後勝出的，前一版留匯入前的，只計一本', () => {
    const out = mergeBookNotes(
      { 'book-1': { text: '原本', updatedAt: T1 }, 'book-2': { text: '不動' } },
      [['book-1', { text: '第一次', updatedAt: T2 }], ['book-1', { text: '第二次', updatedAt: T3 }]],
      NOW
    )
    expect(out.notes['book-1']).toEqual({
      text: '第二次',
      updatedAt: T3,
      previous: { text: '原本', updatedAt: T1, replacedAt: NOW }
    })
    expect(out.notes['book-2']).toEqual({ text: '不動' })
    expect(out.replaced).toBe(1)
  })
})

describe('replaceBookNotes：覆蓋模式', () => {
  test('被覆蓋書城原本的書刪筆記；寫入的書換成檔案的、不留前一版；其他書城不動', () => {
    const out = replaceBookNotes(
      {
        'rm-gone': { text: '被覆蓋刪掉的書' },
        'rm-kept': { text: '本機', previous: { text: '更早', replacedAt: T1 } },
        'kobo-1': { text: '別的書城' }
      },
      ['rm-gone', 'rm-kept'],
      ['rm-kept', 'rm-new'],
      { 'rm-kept': { text: '檔案', updatedAt: T2 } }
    )
    expect(out).toEqual({
      'rm-kept': { text: '檔案', updatedAt: T2 },
      'kobo-1': { text: '別的書城' }
    })
  })
})

describe('seriesKeyOf：跟 APP BookSeries.keyOf 相同', () => {
  test('全形英數轉半形、轉小寫、去空白與標點、羅馬數字轉字母', () => {
    expect(seriesKeyOf('Ｄｒａｇｏｎ　Raja')).toBe('dragonraja')
    expect(seriesKeyOf('龍族（新版）・外傳')).toBe('龍族新版外傳')
    expect(seriesKeyOf('第Ⅲ部')).toBe('第iii部')
    expect(seriesKeyOf('「排球少年!!」')).toBe('排球少年')
  })
})

describe('readIncomingSeries：讀檔案的套書', () => {
  test('沒有 id 或 name 的略過；不認識的鍵與篇章原樣保留；notesPrevious 不讀', () => {
    const out = readIncomingSeries([
      { id: 's1', name: '龍族', arcOrder: ['', '外傳'], extra: 1, notesPrevious: { text: 'x' }, items: [{ bookId: 'b1', arcName: '外傳' }, { volumeNumber: 1 }] },
      { name: '沒有 id' },
      'not-an-object'
    ])
    expect(out).toEqual([{ id: 's1', name: '龍族', arcOrder: ['', '外傳'], extra: 1, items: [{ bookId: 'b1', arcName: '外傳' }] }])
  })

  test('同名的兩筆併成一套，筆記取時間最新的（§14.1）', () => {
    const out = readIncomingSeries([
      { id: 's1', name: '龍族', notes: { text: '舊', updatedAt: T1 }, items: [{ bookId: 'b1' }] },
      { id: 's2', name: '龍 族', notes: { text: '新', updatedAt: T2 }, items: [{ bookId: 'b2' }] }
    ])
    expect(out).toHaveLength(1)
    expect(out[0].notes).toEqual({ text: '新', updatedAt: T2 })
    expect(out[0].items.map((i) => i.bookId)).toEqual(['b1', 'b2'])
  })

  test('舊位置：字串筆記', () => {
    expect(readIncomingSeries([{ id: 's1', name: '龍族', notes: '缺第 7 集', items: [] }], { legacy: true })[0].notes)
      .toEqual({ text: '缺第 7 集' })
  })
})

describe('mergeSeries：合併模式（FR-3）', () => {
  const local = [
    {
      id: 's-local',
      name: '龍族',
      aliases: ['Dragon Raja'],
      notes: { text: '本機的', updatedAt: T1 },
      notesPrevious: { text: '更早', replacedAt: T1 },
      items: [{ bookId: 'b1', volumeNumber: 1 }, { bookId: 'b-local-only', volumeNumber: 9 }]
    },
    { id: 's-other', name: '黃金神威', items: [{ bookId: 'b2' }] },
    { id: 's-untouched', name: '王牌酒保', items: [{ bookId: 'b9' }] }
  ]

  test('以別名的比對鍵對到：欄位換成檔案的，檔案沒有的書留著，筆記照 G；檔案把書移到這一套時從別套移除', () => {
    const incoming = readIncomingSeries([{
      id: 's-app',
      name: '龍族（新版）',
      aliases: ['dragon raja'],
      arcOrder: [''],
      notes: { text: 'APP 的', updatedAt: T2 },
      items: [{ bookId: 'b1', volumeNumber: 1.5 }, { bookId: 'b2', volumeNumber: 2 }]
    }])
    const out = mergeSeries(local, incoming, NOW)
    expect(out.replaced).toBe(1)
    const merged = out.series.find((s) => s.id === 's-app')
    expect(merged).toEqual({
      id: 's-app',
      name: '龍族（新版）',
      aliases: ['dragon raja'],
      arcOrder: [''],
      notes: { text: 'APP 的', updatedAt: T2 },
      notesPrevious: { text: '本機的', updatedAt: T1, replacedAt: NOW },
      items: [{ bookId: 'b1', volumeNumber: 1.5 }, { bookId: 'b2', volumeNumber: 2 }, { bookId: 'b-local-only', volumeNumber: 9 }]
    })
    expect(out.series.find((s) => s.id === 's-other').items).toEqual([])
    expect(out.series.find((s) => s.id === 's-untouched').items).toEqual([{ bookId: 'b9' }])
    expect(out.series).toHaveLength(3)
  })

  test('本機的筆記較新：留著，前一版不動；沒對到的新增', () => {
    const out = mergeSeries(local, readIncomingSeries([
      { id: 's-local', name: '龍族', notes: { text: '舊的', updatedAt: '2026-10-01T00:00:00.000Z' }, items: [] },
      { id: 's-new', name: '排球少年', notes: { text: '新套書' }, items: [{ bookId: 'b5' }] }
    ]), NOW)
    const kept = out.series.find((s) => s.id === 's-local')
    expect(kept.notes).toEqual({ text: '本機的', updatedAt: T1 })
    expect(kept.notesPrevious).toEqual({ text: '更早', replacedAt: T1 })
    expect(out.series.find((s) => s.id === 's-new')).toEqual({ id: 's-new', name: '排球少年', notes: { text: '新套書' }, items: [{ bookId: 'b5' }] })
    expect(out.replaced).toBe(0)
  })
})

describe('replaceSeries：覆蓋模式', () => {
  test('整份換成檔案的，不留前一版', () => {
    expect(replaceSeries(readIncomingSeries([{ id: 's1', name: '龍族', notes: { text: 'x', updatedAt: T1 }, items: [] }])))
      .toEqual([{ id: 's1', name: '龍族', notes: { text: 'x', updatedAt: T1 }, items: [] }])
  })
})
