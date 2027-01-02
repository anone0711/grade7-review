// Drive reports use a separate grant. Only a student can create or revoke their share.
const reportScope = 'https://www.googleapis.com/auth/drive.file';
const reportTag = {grade7: 'family-summary-v1'};
const reportName = '國一複習室 · 成績與錯題.txt';
const reportUpload = 'https://www.googleapis.com/upload/drive/v3/files';
const reportFields = 'id,name,mimeType,ownedByMe,trashed,appProperties,owners(displayName),modifiedTime';
const pickerProject = '493052689822';
let pickerLibrary;

function makeReport() {
  const records = progress.snapshot();
  const study = records.study?.value || {};
  const age = records.age?.value || {};
  const colors = records['chinese-4']?.value || {};
  const count = items => Object.values(items||{}).filter(Boolean).length;
  const lines = [
    '國一複習室 · 學習紀錄',
    '更新時間 '+new Date().toLocaleString('zh-TW',{timeZone:'Asia/Taipei'}),
    '',
    '六科講義 '+count(study.read)+' / 20 章　閃卡 '+count(study.cards)+' 張',
    '國文補充講義　已熟悉 '+count(age.known)+' 個詞語',
    '南叢顏色辨正　已答 '+countAnswers(colors.answers)+' / 50 題'
  ];
  const addMistakes = errors => {
    if(errors?.length)lines.push(...errors.map(item=>'　'+item));
  };
  if(colors.submitted){
    lines.push('顏色辨正 '+colors.score+' 分');
    addMistakes(colors.mistakes);
  }
  lines.push('','每日字音字形');
  const days = Object.keys(records).filter(id=>/^daily-zhuyin-(?:v2-)?\d{4}-\d{2}-\d{2}$/.test(id))
    .sort((a,b)=>b.slice(-10).localeCompare(a.slice(-10)) || b.localeCompare(a));
  if(!days.length)lines.push('尚未開始');
  for(const id of days){
    const day=records[id].value;
    const date=id.slice(-10);
    const label=date+(day.revision === 2 ? '（新版）' : records['daily-zhuyin-v2-'+date] ? '（原卷）' : '');
    if(!day.submitted){
      lines.push(label+'　已答 '+countAnswers(day.answers)+' / 20 題');
      continue;
    }
    const wrong=day.wrong||[];
    lines.push(label+'　'+day.score+' 分　錯題 '+wrong.length+' 題');
    addMistakes(day.mistakes || wrong.map(n=>'第 '+(n+1)+' 題'));
    if(day.retry){
      const retry=day.retry;
      const total=retry.ids.length;
      const answered=countAnswers(retry.answers);
      lines.push('　重練 '+answered+' / '+total+' 題'+(retry.submitted?' · 答對 '+retry.correct+' 題':''));
    }
  }
  lines.push('','六科測驗');
  for(const attempt of [...(study.attempts||[])].reverse()){
    lines.push(attempt.date+'　'+attempt.title+'　'+attempt.score+' 分');
    addMistakes(attempt.results?.flatMap((q,i)=>q.fraction<1?['第 '+(i+1)+' 題 · '+(q.prompt||q.id)]:[]));
  }
  lines.push('','國文補充講義測驗');
  for(const attempt of [...(age.history||[])].reverse()){
    lines.push(attempt.date+'　'+attempt.score+' 分');
    addMistakes(attempt.mistakes);
  }
  return lines.join('\n');
}
function countAnswers(answers) {
  return Object.values(answers||{}).filter(Number.isInteger).length;
}

async function updateReport(file) {
  try {
    await request(reportUpload+'/'+encodeURIComponent(file)+'?uploadType=media&fields=id',{
      method:'PATCH',headers:{'Content-Type':'text/plain; charset=UTF-8'},body:makeReport()
    });
  } catch(error) {
    if(error.message==='expired')throw error;
    throw Error('report');
  }
}

// Authorize only the signed-in account. Never swap accounts during an existing session.
function authorizeReport() {
  if(!session?.token || loading || syncing)throw Error('busy');
  if(session.family)return Promise.resolve();
  const active=session;
  setBusy(true);
  return new Promise((resolve,reject)=>{
    const client=google.accounts.oauth2.initTokenClient({
      client_id:googleClientId,scope:'openid email '+scope+' '+reportScope,
      include_granted_scopes:true,login_hint:active.email,
      error_callback:()=>reject(Error('permission')),
      callback:async response=>{
        try {
          const scopes=response.scope?.split(/\s+/)||[];
          if(!response.access_token || !scopes.includes(reportScope) || !scopes.includes(scope))throw Error('permission');
          const auth={token:response.access_token,expires:Date.now()+Number(response.expires_in)*1000-30000};
          const user=await request('https://openidconnect.googleapis.com/v1/userinfo',{},auth);
          if(session!==active || user.sub!==active.id)throw Error('account');
          Object.assign(active,auth,{family:true});
          if(progress.read('family-share')?.file)dirty=true;
          clearTimeout(expiryTimer);
          expiryTimer=setTimeout(expireSession,Math.max(0,auth.expires-Date.now()));
          resolve();
        }catch(error){reject(error);}
      }
    });
    client.requestAccessToken({prompt:''});
  }).finally(()=>setBusy(false));
}

async function shareReport(email) {
  if(!session?.token || !session.family || loading || syncing)throw Error('busy');
  if(progress.read('family-share')?.file)throw Error('linked');
  if(!email || email.toLowerCase()===session.email.toLowerCase())throw Error('account');
  setBusy(true);
  try {
    const file = await request(drive+'?fields=id',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({name:reportName,mimeType:'text/plain',appProperties:reportTag,writersCanShare:false})
    });
    await updateReport(file.id);
    const grant=await request(drive+'/'+encodeURIComponent(file.id)+'/permissions?sendNotificationEmail=false&fields=id,role',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({type:'user',role:'reader',emailAddress:email})
    });
    if(grant.role!=='reader' || !grant.id)throw Error('permission');
    progress.write('family-share',{file:file.id,permission:grant.id,email});
  } finally {
    setBusy(false);
    if(dirty)await sync();
  }
}
async function stopSharing(){
  const shared=progress.read('family-share');
  if(!session?.token || !session.family || loading || syncing || !shared?.file)throw Error('busy');
  setBusy(true);
  try{
    try{
      await request(drive+'/'+encodeURIComponent(shared.file)+'/permissions/'+encodeURIComponent(shared.permission),{method:'DELETE'});
    }catch(error){
      if(error.message!=='drive-404')throw error;
    }
    progress.write('family-share',{stopped:true});
  }finally{
    setBusy(false);
    if(dirty)await sync();
  }
}
function loadPicker(){
  if(window.google?.picker)return Promise.resolve(window.google.picker);
  if(!pickerLibrary){
    pickerLibrary=new Promise((resolve,reject)=>{
      const script=document.createElement('script');
      script.src='https://apis.google.com/js/api.js';
      script.onerror=()=>reject(Error('picker'));
      script.onload=()=>window.gapi.load('picker',{
        callback:()=>resolve(window.google.picker),
        onerror:()=>reject(Error('picker')),
        timeout:15000,ontimeout:()=>reject(Error('picker'))
      });
      document.head.appendChild(script);
    }).catch(error=>{pickerLibrary=undefined;throw error;});
  }
  return pickerLibrary;
}
async function chooseReports(){
  const active=session;
  if(!active?.token || !active.family)throw Error('permission');
  const picker=await loadPicker();
  if(session!==active || !active.token)throw Error('expired');
  const view=new picker.DocsView(picker.ViewId.DOCS)
    .setOwnedByMe(false).setMimeTypes('text/plain').setMode(picker.DocsViewMode.LIST);
  return new Promise((resolve,reject)=>{
    let dialog;
    let finished=false;
    let focusTimer;
    const finish=(value,error)=>{
      if(finished)return;
      finished=true;
      clearTimeout(focusTimer);
      clearTimeout(timeout);
      window.removeEventListener('focus',onReturn);
      dialog?.dispose();
      if(error)reject(error);
      else resolve(value);
    };
    // A browser can return focus without delivering the Picker callback.
    const onReturn=()=>{
      clearTimeout(focusTimer);
      focusTimer=setTimeout(()=>finish(null),1800);
    };
    const timeout=setTimeout(()=>finish(null),90000);
    window.addEventListener('focus',onReturn);
    const builder=new picker.PickerBuilder()
      .setOrigin(location.origin).setLocale('zh-TW').setAppId(pickerProject)
      .setOAuthToken(active.token).addView(view)
      .setTitle('請選取孩子的「國一複習室 · 成績與錯題.txt」')
      .enableFeature(picker.Feature.MULTISELECT_ENABLED)
      .setCallback(data=>{
        const action=data[picker.Response.ACTION];
        if(action===picker.Action.CANCEL)finish(null);
        if(action===picker.Action.ERROR)finish(null,Error('picker'));
        if(action===picker.Action.PICKED){
          if(session!==active || !active.token)return finish(null,Error('expired'));
          finish((data[picker.Response.DOCUMENTS]||[]).map(doc=>doc[picker.Document.ID]));
        }
      });
    if(window.grade7PickerKey)builder.setDeveloperKey(window.grade7PickerKey);
    try{
      dialog=builder.build();
      dialog.setVisible(true);
    }catch{finish(null,Error('picker'));}
  });
}
async function readReports(selected=[]){
  const active=session;
  if(!active?.token || !active.family)throw Error('permission');
  const stored=progress.read('family-report-files');
  const saved=Array.isArray(stored)?stored:[];
  const ids=new Set([...saved,...selected]);
  const params=new URLSearchParams({
    q:"trashed=false and sharedWithMe=true and name='"+reportName+"'",
    fields:'files('+reportFields+'),nextPageToken',pageSize:'100'
  });
  const files=new Map();
  do{
    const page=await request(drive+'?'+params,{},active);
    for(const file of page.files)files.set(file.id,file);
    if(!page.nextPageToken)break;
    params.set('pageToken',page.nextPageToken);
  }while(true);
  for(const id of ids){
    if(files.has(id))continue;
    try{
      const file=await request(drive+'/'+encodeURIComponent(id)+'?fields='+reportFields,{},active);
      files.set(id,file);
    }catch(error){
      if(!['drive-403','drive-404'].includes(error.message))throw error;
    }
  }
  const reports=[],verified=[];
  for(const file of files.values()){
    if(file.trashed || file.ownedByMe || file.mimeType!=='text/plain' || file.name!==reportName)continue;
    if(file.appProperties?.grade7 && file.appProperties.grade7!==reportTag.grade7)continue;
    try{
      const text=await request(drive+'/'+encodeURIComponent(file.id)+'?alt=media',{raw:true},active);
      if(!isReport(text))continue;
      reports.push({name:file.owners?.[0]?.displayName||'學生',text,updated:file.modifiedTime});
      verified.push(file.id);
    }catch(error){
      if(!['drive-403','drive-404'].includes(error.message))throw error;
    }
  }
  if(session!==active || !active.token)throw Error('expired');
  if(verified.length)progress.write('family-report-files',verified.sort());
  return {reports,skipped:[...ids].filter(id=>!verified.includes(id)).length};
}
function isReport(text){
  return /^國一複習室 · 學習紀錄\r?\n更新時間 /.test(text) && text.includes('每日字音字形');
}
async function refreshReport(){
  if(!session?.token || !session.family || !progress.read('family-share')?.file)throw Error('permission');
  if(loading || syncing)throw Error('busy');
  clearTimeout(timer);
  timer=null;
  dirty=true;
  await sync();
  if(!session?.token)throw Error('expired');
  if(dirty)throw Error('report');
}
window.familyReports={
  account:()=>({email:session?.token?session.email:'',enabled:Boolean(session?.family && session?.token)}),
  authorizeReport, shareReport, stopSharing, readReports, chooseReports, makeReport, refreshReport, isReport
};
