const fs = require('node:fs');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');

const prefix = 'const dailySets = ';
const input = fs.readFileSync('daily-data.js', 'utf8').trim();
assert.ok(input.startsWith(prefix) && input.endsWith(';'));
const manual = JSON.parse(input.slice(prefix.length, -1));
const archive = 'daily-cloud.json';
const published = fs.existsSync(archive) ? JSON.parse(fs.readFileSync(archive, 'utf8')) : [];
const today = process.argv[2] || new Date().toLocaleDateString('sv-SE', {timeZone:'Asia/Taipei'});
assert.match(today, /^\d{4}-\d{2}-\d{2}$/);
const dates = new Set(manual.concat(published).map(set => set.date));
const pool = new Map();
const seen = new Set();
const used = new Map();
const word = t => t.left + t.char + t.right;
const pairKey = pair => pair.map(word).sort().join('／');
const questionKey = options => options.map(pairKey).sort().join('|');
const same = (type, [a,b]) => type === '字音' ? a.p === b.p : a.char === b.char;
const group = (type, pair) => type + (same(type, pair) ? '同' : '異');
const pairOK = pair => pair.length === 2 && pair.some(t => t.known && t.inScope) &&
  pair.every(t => /^[\u3400-\u9fff]$/.test(t.char) && /^[ㄅ-ㄩ]+[ˊˇˋ˙]?$/.test(t.p));

// Keep the actual exam citation attached to each tested pair, even if it was a distractor.
for (const set of manual) {
  for (const q of set.questions) {
    for (const pair of q.options) {
      if (!pairOK(pair) || pair.some(t => /[烙比頃]/.test(t.char))) continue;
      if (q.type === '字形' && pair[0].p !== pair[1].p) continue;
      const key = group(q.type, pair);
      if (!pool.has(key)) pool.set(key, new Map());
      const why = pair === q.options[q.answer] ? q.why : '';
      pool.get(key).set(pairKey(pair), {pair, source:q.source, why});
    }
  }
}

// Match words from different exam questions. For spelling, both blanks must have the same sound.
const words = new Map();
for (const q of manual.flatMap(set => set.questions)) {
  for (const term of q.options.flat()) {
    if (!term.known || !term.inScope || /[烙比頃]/.test(term.char)) continue;
    const relevant = q.options[q.answer].includes(term);
    if (relevant || !words.has(word(term))) words.set(word(term), {term, source:q.source, relevant});
  }
}
const entries = [...words.values()];
for (let i=0; i<entries.length; i++) {
  const {term:a, source, relevant} = entries[i];
  for (const {term:b, source:otherSource, relevant:otherRelevant} of entries.slice(i+1)) {
    if (!relevant && !otherRelevant) continue;
    if (a.char !== b.char && a.p !== b.p) continue;
    if (word(a).includes(word(b)) || word(b).includes(word(a))) continue;
    const pair = [a,b];
    const types = a.p === b.p ? ['字形','字音'] : ['字音'];
    for (const type of types) {
      const choices = pool.get(group(type, pair));
      if (!choices.has(pairKey(pair))) choices.set(pairKey(pair), {pair, source:relevant ? source : otherSource});
    }
  }
}

function record(set) {
  for (const q of set.questions) {
    seen.add(questionKey(q.options));
    const id = q.type + pairKey(q.options[q.answer]);
    used.set(id, set.date);
  }
}
for (const set of manual.concat(published).sort((a,b) => a.date.localeCompare(b.date))) record(set);

const prompts = {
  字音同:'下列哪一組「　」中的兩字，聲母、韻母和聲調都相同？',
  字音異:'下列哪一組「　」中的兩字，讀音前後不同？',
  字形同:'將「　」內的注音寫成國字，哪一組前後用字相同？',
  字形異:'將「　」內的注音寫成國字，哪一組應寫成兩個不同的字？'
};
function makeDay(date) {
  const source = manual.find(s => s.date <= date);
  const questions = [];
  const assigned = new Set();
  const characters = new Set();
  const rank = key => createHash('sha256').update(date + key).digest('hex');
  for (const type of ['字音','字形']) {
    for (const match of [true,false]) {
      const key = type + (match ? '同' : '異');
      const opposite = type + (match ? '異' : '同');
      const ordered = label => [...pool.get(label).values()].map(item => {
        const id = pairKey(item.pair);
        return {...item, id, last:used.get(type + id) || '', rank:rank(label + id)};
      }).sort((a,b) => a.last.localeCompare(b.last) || a.rank.localeCompare(b.rank));
      const correct = ordered(key);
      const other = ordered(opposite).reverse();
      for (let i=0; i<5; i++) {
        const choice = correct.find(item => !assigned.has(item.id) &&
          item.pair.every(t => !characters.has(t.char)) && !item.last) ||
          correct.find(item => !assigned.has(item.id) && item.pair.every(t => !characters.has(t.char)));
        assert.ok(choice, '題庫不足');
        choice.pair.forEach(t => characters.add(t.char));
        const distractors = other.filter(item => !assigned.has(item.id) &&
          item.pair.every(t => !choice.pair.some(answerTerm => answerTerm.char === t.char)));
        let options;
        for (let start=0; start+2<distractors.length; start++) {
          const candidates = [choice, ...distractors.slice(start,start+3)];
          const pairs = candidates.map(item => item.pair);
          if (!seen.has(questionKey(pairs))) {
            options = pairs;
            break;
          }
        }
        assert.ok(options, '缺少新題組');
        options.forEach(pair => assigned.add(pairKey(pair)));
        const answer = (questions.length + Number(date.slice(-2))) % 4;
        options.splice(answer, 0, options.shift());
        assert.equal(options.filter(pair => same(type, pair) === match).length, 1);
        assert.ok(options.every(pairOK));
        const [a,b] = choice.pair;
        const why = choice.why || '「'+word(a)+'」的'+a.char+'讀'+a.p+'，「'+word(b)+'」的'+b.char+'讀'+b.p+'。'+
          (type === '字音' ? '兩字讀音' : '兩個詞的用字') + (match ? '相同。' : '不同。');
        questions.push({type, prompt:prompts[key], why, options, answer, source:choice.source});
      }
    }
  }
  questions.sort((a,b) => a.type.localeCompare(b.type) ||
    rank(questionKey(a.options)).localeCompare(rank(questionKey(b.options))));
  assert.equal(questions.length, 20);
  assert.equal(assigned.size, 80);
  return {date, questions, description:source.description, exam:source.exam};
}

// Generate ahead of the release time so that the 18:00 page is independent of queue delays.
const first = Date.parse('2026-12-31');
const end = Date.parse(today) + 7 * 86400000;
for (let at = first; at <= end; at += 86400000) {
  const date = new Date(at).toISOString().slice(0,10);
  if (dates.has(date)) continue;
  const set = makeDay(date);
  record(set);
  published.push(set);
  console.log(date, set.questions.length);
}
const signatures = new Set(manual.flatMap(set => set.questions.map(q => questionKey(q.options))));
for (const set of published) {
  assert.equal(set.questions.length, 20);
  assert.equal(set.questions.filter(q => q.type === '字音').length, 10);
  for (const q of set.questions) {
    const id = questionKey(q.options);
    assert.ok(!signatures.has(id), '題目重複 '+set.date);
    signatures.add(id);
    assert.ok(q.source?.url?.startsWith('https://') && q.source.number && q.why);
    assert.equal(q.options.length, 4);
    assert.ok(q.options.every(pairOK));
    if (q.type === '字形') assert.ok(q.options.every(([a,b]) => a.p === b.p));
    const match = q.prompt === prompts[q.type+'同'];
    assert.equal(q.options.filter(pair => same(q.type, pair) === match).length, 1);
    assert.equal(same(q.type, q.options[q.answer]), match);
  }
}
console.log('驗證完成', published.length, '天', published.length * 80, '組選項');
fs.writeFileSync(archive, JSON.stringify(published) + '\n');
