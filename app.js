const el = id => document.getElementById(id);
const subjects = [
  ['chinese','國文',34,'#8f4728','#f9e7d7'],
  ['math','數學',25,'#355995','#e4edf9'],
  ['biology','生物',40,'#286b54','#dfefe6'],
  ['social','社會',34,'#6b5084','#f0e8f5']
];
const fileMode = location.protocol === 'file:';
const status = message => { el('status').textContent = message; };
const frame = el('viewer');
const login = el('login');
const logout = el('logout');
const scope = 'https://www.googleapis.com/auth/drive.appdata';
const drive = 'https://www.googleapis.com/drive/v3/files';
let session = null;
let syncing = false;
let dirty = false;
let timer;
let activeRoute = '';
let loading = false;
const originalName = 'grade7-advanced-v1-';

function board() {
  let total = 0;
  const rows = subjects.map(([id, subject, count, tone, tint]) => {
    const cells = [1,2,3].map(n => {
      const r = progress.read(id + '-' + n);
      const done = r?.submitted;
      const answered = Object.values(r?.answers || {}).filter(v => String(v).trim()).length;
      let text = answered ? '已答 ' + answered + '/' + count : '開始作答';
      if (done) {
        total++;
        text = r.score + ' 分 · 訂正';
      }
      return '<a class="paper '+(done?'done':answered?'working':'')+'" href="#'+id+'/'+n+(done?'/review':'')+'"><div><b>第'+n+'回</b><small>'+text+'</small></div><span>↗</span></a>';
    });
    return '<div class="row"><div class="subject" style="--tone:'+tone+';--tint:'+tint+'"><div class="icon">'+subject[1]+'</div><div><strong>'+subject+'</strong><small>每回 '+count+' 題</small></div></div>'+cells.join('')+'</div>';
  });
  el('board').innerHTML = '<div class="row"><span>科目</span><span>第一回</span><span>第二回</span><span>第三回</span></div>'+rows.join('');
  el('completed').textContent = total + ' / 12';
  el('bar').style.width = 100 * total / 12 + '%';
}

function route() {
  const route = location.hash.slice(1);
  const match = /^(chinese|math|biology|social)\/([1-3])(\/review)?$/.exec(route);
  const src = match ? match[1]+'.html#paper-'+match[2]+(match[3]?'-review':'') :
    ({study:'study.html#plan',age:'age.html',colors:'chinese.html#colors'})[route];
  el('home').hidden = Boolean(src);
  frame.hidden = !src;
  login.hidden = Boolean(session?.token);
  logout.hidden = !session;
  if (src && activeRoute !== src) frame.src = src;
  if (!src) {
    if (activeRoute) frame.src = 'about:blank';
    board();
  }
  activeRoute = src || '';
  window.scrollTo(0,0);
}

function setBusy(value) {
  loading = value;
  login.disabled = value;
  logout.disabled = value;
  frame.inert = value;
  el('home').inert = value;
}

async function request(url, options = {}) {
  const auth = session;
  if (!auth || Date.now() >= auth.expires) throw Error('expired');
  const response = await fetch(url, {...options, headers:{Authorization:'Bearer '+auth.token, ...options.headers}});
  if (response.status === 401) throw Error('expired');
  if (!response.ok) throw Error('drive-'+response.status);
  return response.json();
}

function deviceId() {
  let id = localStorage.getItem('grade7-advanced-device');
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem('grade7-advanced-device',id);
  }
  return id;
}

async function restore() {
  const params = new URLSearchParams({
    spaces:'appDataFolder',q:"trashed=false and name contains '"+originalName+"'",
    fields:'nextPageToken,files(id,name,modifiedTime)',pageSize:'100'
  });
  const files = [];
  do {
    const page = await request(drive+'?'+params);
    files.push(...page.files);
    if (!page.nextPageToken) break;
    params.set('pageToken',page.nextPageToken);
  } while (true);
  const own = files.filter(f=>f.name===session.name).sort((a,b)=>b.modifiedTime.localeCompare(a.modifiedTime));
  session.file = own[0]?.id;
  const snapshots = await Promise.all(files.map(f=>request(drive+'/'+encodeURIComponent(f.id)+'?alt=media')));
  const combined = {};
  for (const file of snapshots) {
    if (file.version !== 1 || !file.records) continue;
    for (const [id,item] of Object.entries(file.records)) {
      if (item?.changed > (combined[id]?.changed || 0)) combined[id] = item;
    }
  }
  progress.merge(combined);
}

async function upload() {
  const data = JSON.stringify({version:1,records:progress.snapshot()});
  const endpoint = 'https://www.googleapis.com/upload/drive/v3/files';
  if (session.file) {
    await request(endpoint+'/'+encodeURIComponent(session.file)+'?uploadType=media&fields=id',{
      method:'PATCH',headers:{'Content-Type':'application/json'},body:data
    });
    return;
  }
  const boundary = 'grade7_'+crypto.randomUUID();
  const metadata = JSON.stringify({name:session.name,parents:['appDataFolder'],mimeType:'application/json'});
  const body = '--'+boundary+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'+metadata+
    '\r\n--'+boundary+'\r\nContent-Type: application/json\r\n\r\n'+data+'\r\n--'+boundary+'--';
  const result = await request(endpoint+'?uploadType=multipart&fields=id',{
    method:'POST',headers:{'Content-Type':'multipart/related; boundary='+boundary},body
  });
  session.file = result.id;
}

async function sync() {
  if (!session || syncing || loading || !dirty) return;
  syncing = true;
  dirty = false;
  try {
    await upload();
    status(session.email + (dirty?' · 儲存中':' · 已同步'));
  } catch (error) {
    dirty = true;
    status(error.message==='expired'?'登入已過期，進度已留在本機。請重新登入。':'雲端同步失敗，已保留本機進度。');
    if (error.message==='expired') {
      session.token = '';
      login.hidden = false;
    } else timer = setTimeout(()=>{timer=null;sync();},15000);
  } finally {
    syncing = false;
    if (dirty && session?.token && !timer) timer = setTimeout(()=>{timer=null;sync();},900);
  }
}

progress.onSave(id => {
  if (id === 'localError') {
    status('瀏覽器無法寫入本機儲存空間。');
    return;
  }
  if (!session) { status('本機已儲存'); return; }
  dirty = true;
  if (!session.token) return;
  status(session.email+' · 儲存中');
  clearTimeout(timer);
  timer = setTimeout(()=>{timer=null;sync();},700);
});

async function signedIn(response) {
  if (response.error || !response.access_token || !response.scope?.includes(scope)) {
    status('請允許儲存應用程式資料，才能跨裝置接續。');
    setBusy(false);
    return;
  }
  const previous = session;
  const guest = previous ? {} : progress.snapshot();
  const auth = {token:response.access_token,expires:Date.now()+Number(response.expires_in)*1000-30000};
  session = auth;
  try {
    const user = await request('https://openidconnect.googleapis.com/v1/userinfo');
    if (!user.sub || !user.email) throw Error('identity');
    auth.id = user.sub;
    auth.email = user.email;
    auth.name = originalName + deviceId() + '.json';
    progress.select(auth.id);
    await restore();
    if (Object.keys(guest).length && !Object.keys(progress.snapshot()).length &&
        confirm('此帳號還沒有進度。要將本機訪客的作答匯入這個帳號嗎？')) progress.merge(guest);
    dirty = Object.keys(progress.snapshot()).length > 0;
    status(auth.email+' · '+(dirty?'儲存中':'已登入'));
    login.hidden = true;
    logout.hidden = false;
    if (activeRoute) frame.src = 'about:blank';
    activeRoute = '';
    route();
  } catch (err) {
    session = previous;
    progress.select(previous?.id || 'guest');
    status(err.message==='drive-403'?'Google Drive 尚未授權，請確認 Drive API 和應用程式資料權限。':'無法讀取雲端進度，請重新登入。');
  } finally {
    setBusy(false);
    if (dirty) await sync();
  }
}

function startLogin() {
  if (fileMode) { status('本機版會保存進度。Google 登入請使用已發布的 HTTPS 網站。'); return; }
  if (!googleClientId) { status('此網站尚待設定 Google 網頁用戶端 ID，目前使用本機進度。'); return; }
  if (!window.google?.accounts?.oauth2) { status('Google 登入尚未載入，請稍後再試。'); return; }
  setBusy(true);
  const client = google.accounts.oauth2.initTokenClient({
    client_id:googleClientId,scope:'openid email '+scope,include_granted_scopes:false,
    callback:signedIn,error_callback:()=>{setBusy(false);status('登入視窗已關閉，請重試。');}
  });
  try { client.requestAccessToken({prompt:'select_account'}); }
  catch { setBusy(false); status('無法開啟 Google 登入，請檢查瀏覽器的彈出視窗設定。'); }
}

login.onclick = startLogin;
logout.onclick = async () => {
  clearTimeout(timer);
  if (dirty && session?.token) await sync();
  if (syncing || dirty) { status('仍有本機進度待同步，請稍後再登出或重新登入。'); return; }
  session = null;
  progress.select('guest');
  activeRoute = '';
  frame.src = 'about:blank';
  location.hash = '';
  status('已登出 · 訪客本機進度');
  route();
};
  if (!fileMode && googleClientId) {
  const script = document.createElement('script');
  script.src = 'https://accounts.google.com/gsi/client';
  script.async = true;
  script.onerror = () => status('Google 登入載入失敗，請檢查連線。');
  document.head.appendChild(script);
}
if (fileMode) status('本機版 · 進度儲存在此瀏覽器');
else if (!googleClientId) status('Google 登入待設定 · 本機進度');
window.addEventListener('hashchange',route);
window.addEventListener('online',sync);
window.addEventListener('beforeunload',event=>{
  if (session && (dirty || syncing)) { event.preventDefault(); event.returnValue=''; }
});
window.addEventListener('visibilitychange',()=>{ if (document.hidden && dirty) sync(); });
route();
