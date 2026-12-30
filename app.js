const el = id => document.getElementById(id);
const fileMode = location.protocol === 'file:';
const status = message => {
  el('status').textContent = message;
  el('sendReport').hidden = !session?.token || !progress.read('family-share')?.file;
  const pending = session?.token && progress.guestPapers();
  el('importPaper').hidden = !pending?.length;
  if (pending?.length) el('importPaper').textContent = '匯入本機作答 · '+pending[0].date.slice(-5).replace('-','/');
};
const frame = el('viewer');
const login = el('login');
const logout = el('logout');
const scope = 'https://www.googleapis.com/auth/drive.appdata';
const drive = 'https://www.googleapis.com/drive/v3/files';
let session = null;
let syncing = false;
let dirty = false;
let timer;
let expiryTimer;
let activeRoute = '';
let loading = false;
const originalName = 'grade7-advanced-v1-';

function board() {
  const study = progress.read('study');
  const age = progress.read('age');
  const colors = progress.read('chinese-4');
  const read = Object.values(study?.read || {}).filter(Boolean).length;
  const known = Object.values(age?.known || {}).filter(Boolean).length;
  const answered = Object.values(colors?.answers || {}).filter(Number.isInteger).length;
  el('studyCount').textContent = '已完成 ' + read + ' / 20 章';
  el('ageCount').textContent = '已熟悉 ' + known + ' 個詞語';
  el('colorCount').textContent = colors?.submitted ? colors.score + ' 分 · 查看訂正' : '已答 ' + answered + ' / 50 題';
  el('colorLink').href = colors?.submitted ? '#colors-review' : '#colors';
  const dates = Object.keys(progress.snapshot()).filter(id=>id.startsWith('daily-zhuyin-'));
  const completed = dates.filter(id=>progress.read(id)?.submitted).length;
  el('dailyCount').textContent = completed ? '已交卷 '+completed+' 天 · 查看紀錄 ↗' : '開始練習 ↗';
  const examDate = study?.settings?.exam || '2026-12-31';
  el('examDate').textContent = examDate.slice(5).replace('-', '/');
}

function route() {
  const route = location.hash.slice(1);
  const pages = new Map([
    ['daily','daily.html'], ['family','family.html?v=5'],
    ['study','study.html#home'], ['plan','study.html#plan'],
    ['age','age.html'], ['colors','colors.html#colors'], ['colors-review','colors.html#colors-review']
  ]);
  const day = /^daily\/(\d{4}-\d{2}-\d{2})$/.exec(route);
  const src = day ? 'daily.html?date='+day[1] : pages.get(route);
  el('home').hidden = Boolean(src);
  frame.hidden = !src;
  login.hidden = Boolean(session?.token);
  logout.hidden = !session;
  login.disabled = loading;
  if (!session && src?.startsWith('daily.html') && !fileMode) {
    status('訪客作答只存在這個瀏覽器。請用孩子的 Google 帳號登入，才能更新家長報表。');
  }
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
  el('sendReport').disabled = value;
  el('importPaper').disabled = value;
  frame.inert = value;
  el('home').inert = value;
}

async function request(url, options = {}, auth = session) {
  if (!auth || Date.now() >= auth.expires) throw Error('expired');
  const response = await fetch(url, {...options, headers:{Authorization:'Bearer '+auth.token, ...options.headers}});
  if (response.status === 401) throw Error('expired');
  if (!response.ok) throw Error('drive-'+response.status);
  if (response.status === 204) return;
  return options.raw ? response.text() : response.json();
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
  return combined;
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

function expireSession() {
  if (!session) return;
  session.token = '';
  el('importDialog').close();
  if (activeRoute.startsWith('family.html')) frame.src = activeRoute;
  login.hidden = false;
  login.textContent = '重新登入 Google';
  status(session.email + ' · 登入已過期。請在此瀏覽器重新登入同一帳號，補送本機進度。');
}

async function sync() {
  if (!session?.token || syncing || loading || !dirty) return;
  syncing = true;
  el('sendReport').disabled = true;
  dirty = false;
  try {
    await upload();
    const shared = progress.read('family-share');
    if(shared?.file && session.family)await updateReport(shared.file);
    if (!session.token) return;
    let message = '已同步';
    if (shared?.file) {
      if (session.family) {
        const lastDay = Object.keys(progress.snapshot()).filter(id=>id.startsWith('daily-zhuyin-')).sort().pop();
        const day = lastDay && progress.read(lastDay);
        message = '家長報表已更新 '+new Date().toLocaleTimeString('zh-TW',{timeZone:'Asia/Taipei',hour12:false});
        if (day) {
          const result = day.submitted ? day.score+' 分' : '已答 '+countAnswers(day.answers)+' 題';
          message += ' · '+lastDay.slice(-5).replace('-','/')+' '+result;
        }
      } else {
        message = '個人進度已同步，請按「同步家長報表」恢復授權';
      }
    }
    status(session.email+' · '+(dirty?'儲存中':message));
  } catch (error) {
    dirty = true;
    status(error.message==='expired'?'登入已過期，進度已留在本機。請重新登入。':error.message==='report'?'個人進度已存，家長報表更新失敗。請按「同步家長報表」重試。':'雲端同步失敗，已保留本機進度。');
    if (error.message==='expired') expireSession();
    else if (session.token) {
      clearTimeout(timer);
      timer = setTimeout(()=>{timer=null;sync();},15000);
    }
  } finally {
    syncing = false;
    el('sendReport').disabled = loading;
    if (dirty && session?.token && !timer) timer = setTimeout(()=>{timer=null;sync();},900);
  }
}

progress.onSave(id => {
  if (id === 'localError') {
    status('瀏覽器無法寫入本機儲存空間。');
    return;
  }
  if (!session) { status('已存於此瀏覽器。請用孩子的 Google 帳號登入，再按「匯入本機作答」。'); return; }
  dirty = true;
  if (!session.token) {
    status('進度已存於此瀏覽器。請重新登入同一帳號，補送家長報表。');
    return;
  }
  status(session.email+' · 儲存中');
  clearTimeout(timer);
  timer = null;
  if (id.startsWith('daily-zhuyin-') && progress.read(id)?.submitted) {
    sync();
    return;
  }
  timer = setTimeout(()=>{timer=null;sync();},700);
});

el('importPaper').onclick = () => {
  if (loading || !session?.token) return;
  const list = el('guestPapers');
  list.replaceChildren();
  el('importAccount').textContent = '目前帳號 '+session.email;
  for (const paper of progress.guestPapers()) {
    const button = document.createElement('button');
    button.className = 'button';
    button.textContent = paper.date+' · '+(paper.day.submitted ? '已交卷 '+paper.day.score+' 分' : '已答 '+paper.answered+' / 20 題');
    button.onclick = () => {
      const current = progress.guestPapers().find(item=>item.id===paper.id);
      if (!session?.token || !current || JSON.stringify(current.day)!==JSON.stringify(paper.day)) {
        el('importDialog').close();
        status('本機紀錄已變更，請重新選取日期。');
        return;
      }
      const warning = current.replacing ? '這會取代此帳號當天尚未交卷的作答。' : '';
      if (!confirm('確認 '+paper.date+' 的作答屬於 '+session.email+'？'+warning+'匯入後會同步至此帳號及已分享的家長報表。')) return;
      el('importDialog').close();
      progress.write(paper.id,paper.day);
      if (activeRoute.startsWith('daily.html') || activeRoute.startsWith('family.html')) frame.src = activeRoute;
      else if (!activeRoute) board();
    };
    list.append(button);
  }
  if (list.childElementCount) el('importDialog').showModal();
};

el('sendReport').onclick = async () => {
  if (loading || syncing || !session?.token) return;
  status('正在同步家長報表…');
  try {
    await authorizeReport();
    await refreshReport();
  } catch (error) {
    if (error.message==='expired') expireSession();
    else if (error.message==='permission') status('請允許個別檔案權限，再按「同步家長報表」。');
    else if (error.message==='account') status('請使用目前登入的孩子帳號授權。');
    else status('家長報表尚未更新，請稍後再試。');
  }
};

async function signedIn(response) {
  if (response.error || !response.access_token) {
    status('Google 登入未完成，請重新登入。');
    setBusy(false);
    return;
  }
  if (!response.scope?.split(/\s+/).includes(scope)) {
    status('請允許儲存應用程式資料，才能跨裝置接續。');
    setBusy(false);
    return;
  }
  const previous = session;
  const guest = previous ? {} : progress.snapshot();
  const auth = {token:response.access_token,expires:Date.now()+Number(response.expires_in)*1000-30000,
    family:response.scope.split(/\s+/).includes(reportScope)};
  session = auth;
  try {
    const user = await request('https://openidconnect.googleapis.com/v1/userinfo');
    if (!user.sub || !user.email) throw Error('identity');
    auth.id = user.sub;
    auth.email = user.email;
    auth.name = originalName + deviceId() + '.json';
    const remote = await restore();
    progress.select(auth.id);
    progress.merge(remote);
    if (Object.keys(guest).length && !Object.keys(progress.snapshot()).length &&
        confirm('要將本機訪客進度匯入 '+auth.email+' 嗎？請先確認這些紀錄是你自己的。')) progress.merge(guest);
    clearTimeout(expiryTimer);
    expiryTimer = setTimeout(expireSession, Math.max(0, auth.expires-Date.now()));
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
    status(err.message==='drive-403'?'請允許 Google 雲端硬碟的應用程式資料權限，再登入一次。':'無法讀取雲端進度，請重新登入。');
  } finally {
    setBusy(false);
    if (dirty) await sync();
  }
}

function startLogin() {
  if (loading || syncing) return;
  if (fileMode) { status('本機版會保存進度。Google 登入請使用已發布的 HTTPS 網站。'); return; }
  if (!googleClientId) { status('Google 登入尚未啟用。進度會自動保存在這個瀏覽器。'); return; }
  if (!window.google?.accounts?.oauth2) { status('Google 登入尚未載入，請稍後再試。'); return; }
  setBusy(true);
  try {
    const client = google.accounts.oauth2.initTokenClient({
      client_id:googleClientId,scope:'openid email '+scope,include_granted_scopes:true,
      callback:signedIn,error_callback:()=>{setBusy(false);status('登入視窗已關閉，請重試。');}
    });
    client.requestAccessToken({prompt:'select_account'});
  }
  catch { setBusy(false); status('無法開啟 Google 登入，請檢查瀏覽器的彈出視窗設定。'); }
}

login.onclick = startLogin;
logout.onclick = async () => {
  if (loading || syncing) return;
  clearTimeout(timer);
  if (dirty && session?.token) await sync();
  if (dirty && !confirm('尚有進度只保存在這個瀏覽器。要先登出，等下次登入同一帳號再同步嗎？')) return;
  clearTimeout(expiryTimer);
  clearTimeout(timer);
  dirty = false;
  session = null;
  login.textContent = '使用 Google 帳號登入';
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
