const rounds = ['第一回', '第二回', '第三回'];
const letters = 'ABCD';
const params = new URLSearchParams(location.search);
const requestedRound = Number(params.get('round'));
const round = rounds[requestedRound - 1] ? requestedRound : 1;
const requestedSubject = params.get('subject');
const subject = Object.hasOwn(advancedPapers, requestedSubject) ? requestedSubject : 'chinese';
const catalog = advancedPapers[subject];
const paper = catalog.papers[round - 1];
const key = 'grade7-mock-v2:' + round + ':' + subject;
const civicsKey = key + ':civics-2';
const isRevisedCivics = n => subject === 'social' && n <= paper.sections[0].last;
const get = id => document.getElementById(id);
const escape = value => String(value ?? '').replace(/[&<>"']/g, char =>
  ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'})[char]);
const responses = {};
function loadResponses(storageKey) {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || '{}');
    if (saved && typeof saved === 'object' && !Array.isArray(saved)) return saved;
  } catch {
    get('storage-error').hidden = false;
  }
  return {};
}
const originalResponses = loadResponses(key);
const civicsResponses = subject === 'social' ? loadResponses(civicsKey) : {};
for (const q of paper.questions) {
  const answer = (isRevisedCivics(q.n) ? civicsResponses : originalResponses)[q.n];
  if (q.options ? /^[A-D]$/.test(answer) : typeof answer === 'string') responses[q.n] = answer;
}

function switchLink(label, toRound, toSubject) {
  const current = toRound === round && toSubject === subject ? ' aria-current="page"' : '';
  return '<a href="?round='+toRound+'&amp;subject='+toSubject+'"'+current+'>'+escape(label)+'</a>';
}

function groupView(group) {
  let table = '';
  if (group.rows) {
    const [header, ...rows] = group.rows;
    const tr = (row, tag) => '<tr>'+row.map(value => '<'+tag+'>'+escape(value)+'</'+tag+'>').join('')+'</tr>';
    table = '<div class="table-wrap"><table aria-label="'+escape(group.label)+'"><thead>'+tr(header,'th')+
      '</thead><tbody>'+rows.map(row => tr(row,'td')).join('')+'</tbody></table></div>';
  }
  return '<section class="stimulus"><h3>第 '+group.first+'～'+group.last+' 題 · '+escape(group.label)+
    '</h3><p>'+escape(group.description)+'</p>'+table+'</section>';
}

function questionView(q) {
  const id = 'q-'+q.n;
  const name = 'answer-'+q.n;
  const prompt = '<span class="q-number">'+q.n+'.</span>'+escape(q.prompt);
  let content;
  if (q.options) {
    const options = q.options.map((option, index) => {
      const letter = letters[index];
      const checked = responses[q.n] === letter ? ' checked' : '';
      return '<label class="option"><input type="radio" name="'+name+'" value="'+letter+'" data-question="'+q.n+'"'+checked+
        '><b>'+letter+'.</b><span>'+escape(option)+'</span></label>';
    });
    content = '<fieldset><legend>'+prompt+'</legend><div class="options">'+options.join('')+'</div></fieldset>';
  } else {
    const attrs = 'class="response" id="'+name+'" data-question="'+q.n+'"';
    const label = '<label for="'+name+'"><strong>'+prompt+'</strong></label>';
    const response = escape(responses[q.n]);
    content = label+(q.n >= 24 ? '<textarea '+attrs+' rows="4">'+response+'</textarea>' :
      '<input '+attrs+' type="text" value="'+response+'" autocomplete="off">');
  }
  return '<article class="question" id="'+id+'">'+content+'</article>';
}

function updateProgress() {
  let answered = 0;
  for (const link of get('jump').querySelectorAll('a')) {
    const number = link.textContent;
    const done = Boolean(responses[number]?.trim());
    if (done) answered++;
    link.classList.toggle('done', done);
    link.setAttribute('aria-label', '第 '+number+' 題'+(done ? '，已作答' : '，未作答'));
  }
  get('count').textContent = '已答 '+answered+' / '+paper.questions.length+' 題';
  get('progress').value = answered;
}

get('rounds').innerHTML = rounds.map((name, index) => switchLink(name, index + 1, subject)).join('');
get('subjects').innerHTML = Object.entries(advancedPapers).map(([code, item]) => switchLink(item.name, round, code)).join('');
get('paper-title').textContent = rounds[round - 1]+' · '+catalog.name+'｜'+paper.title;
get('scope').textContent = catalog.scope;
get('instructions').textContent = paper.questions.length+' 題｜100 分。'+
  (subject === 'math' ? '計算題請寫出過程。' : '每題選一個最佳答案。')+'作答存於此瀏覽器，可用答案 PDF 核對。';
if (paper.questions.some(q => isRevisedCivics(q.n) && originalResponses[q.n] && !civicsResponses[q.n])) {
  get('instructions').textContent += '公民題組已更新，請重新作答。';
}
get('jump').innerHTML = paper.questions.map(q => '<a href="#q-'+q.n+'">'+q.n+'</a>').join('');
get('questions').innerHTML = paper.questions.map(q => {
  const section = paper.sections.find(item => item.first === q.n);
  const group = paper.groups.find(item => item.first === q.n);
  const title = section ? '<h2 class="section-name">'+section.name+' · 第 '+section.first+
    (section.first === section.last ? '' : '～'+section.last)+' 題，每題 '+section.points+' 分</h2>' : '';
  return title+(group ? groupView(group) : '')+questionView(q);
}).join('');
get('questions').addEventListener('input', event => {
  const {question} = event.target.dataset;
  if (!question) return;
  responses[question] = event.target.value;
  updateProgress();
  try {
    // Revised civics responses have a separate key so old choices cannot attach to new questions.
    const storageKey = isRevisedCivics(Number(question)) ? civicsKey : key;
    const saved = loadResponses(storageKey);
    saved[question] = event.target.value;
    localStorage.setItem(storageKey, JSON.stringify(saved));
  } catch {
    get('storage-error').hidden = false;
  }
});
get('progress').max = paper.questions.length;
updateProgress();
