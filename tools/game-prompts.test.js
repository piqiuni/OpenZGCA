import test from 'node:test'
import assert from 'node:assert/strict'
import { templates } from '../src/games/catalog.js'
import { briefs, improvements, buildPrompt } from '../src/games/hosts/prompts.js'

test('every creation, iteration and PR brief requires a staged grill-me interview', () => {
  assert.deepEqual(Object.keys(briefs).sort(), Object.keys(templates).sort())
  const tasks = [ ...Object.keys(templates).map(id => ({ mode: 'template', id })), { mode: 'custom' },
    ...Object.keys(improvements).map(focus => ({ mode: 'improve', focus })), { mode: 'pr' } ]
  const prompts = tasks.map(task => buildPrompt({ ...task, title: '实验班' }))
  assert.equal(new Set(prompts).size, tasks.length)
  for (const text of prompts) {
    for (const phrase of ['$grill-me','分组提问','一次提出 3 至 5 个','等我统一回答','手动访谈','验收标准','明确确认','不要提交','实验班']) assert.ok(text.includes(phrase))
    assert.doesNotMatch(text, /undefined|npm run|直接执行|只问一个/)
  }
})

test('only a matching template request carries the preview data', () => {
  const data = { id: 'quiz', config: { seconds: 79, title: '新题库', questions: [{ question: '校园路线' }] } }
  assert.ok(buildPrompt({ ...data, mode: 'template' }).includes(JSON.stringify(data.config)))
  for (const mode of ['pr', 'custom', 'improve']) {
    assert.doesNotMatch(buildPrompt({ ...data, mode, focus: 'gameplay' }), /新题库|校园路线/)
  }
})
