import {CATEGORIES, amountCents, validRow, csv} from './core.mjs';
const $=x=>document.getElementById(x), files=[], rows=[];
let running=false, uid=0;
const money=n=>new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB'}).format(n/100);
const el=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;};
function fileList(){
 $('fileList').replaceChildren();
 for(const f of files){const div=el('div',undefined,'file'),name=el('div',undefined,'fileName');name.append(el('strong',f.file.name),el('small',f.status||Math.ceil(f.file.size/1024)+' КБ',f.failed?'file-error':''));div.append(name);const b=el('button','Удалить');b.disabled=running;b.onclick=()=>{files.splice(files.indexOf(f),1);fileList();};div.append(b);$('fileList').append(div);}
 $('recognize').disabled=running||!files.some(f=>!f.done)||!$('consent').checked;
}
function addFiles(list){
 if(running)return;
 const rejected=[];
 for(const file of list){if(files.length>=20||file.size>10*1024*1024||!['image/png','image/jpeg','image/webp','application/pdf'].includes(file.type)){rejected.push(file.name);continue;}if(!files.some(f=>f.file.name===file.name&&f.file.size===file.size&&f.file.lastModified===file.lastModified))files.push({file,done:false,status:''});}
 $('status').textContent=rejected.length?'Не добавлены: '+rejected.join(', '):'';fileList();
}
$('files').onchange=e=>{addFiles(e.target.files);e.target.value='';};
$('consent').onchange=fileList;
const drop=$('drop');for(const evt of ['dragenter','dragover'])drop.addEventListener(evt,e=>{e.preventDefault();drop.classList.add('drag');});for(const evt of ['dragleave','drop'])drop.addEventListener(evt,e=>{e.preventDefault();drop.classList.remove('drag');});drop.ondrop=e=>addFiles(e.dataTransfer.files);
const read=file=>new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=reject;r.readAsDataURL(file);});
function duplicates(){const seen=new Map();for(const r of rows){const key=[r.date,r.type,amountCents(r.amount),r.account,r.category].join('|');if(!validRow(r))continue;seen.set(key,(seen.get(key)||0)+1);}return r=>validRow(r)&&(seen.get([r.date,r.type,amountCents(r.amount),r.account,r.category].join('|'))||0)>1;}
function update(){
 const dupe=duplicates();let expense=0,income=0,unconfirmed=0,invalid=0;
 for(const r of rows){const cents=amountCents(r.amount)||0;if(r.type==='Доход')income+=cents;if(r.type==='Расход')expense+=cents;if(!validRow(r))invalid++;if((r.review||dupe(r))&&!r.confirmed)unconfirmed++;}
 $('count').textContent=rows.length;$('expense').textContent=money(expense);$('income').textContent=money(income);
 $('download').disabled=running||!rows.length||rows.length>1000||invalid>0||unconfirmed>0;
 $('exportStatus').textContent=rows.length>1000?'Лимит CSV — 1000 операций.':[invalid?'Некорректных строк: '+invalid:'',unconfirmed?'Требуют подтверждения: '+unconfirmed:''].filter(Boolean).join(' · ');
}
function field(r,k,kind='input',options=[]){
 const e=el(kind);if(kind==='select'){for(const val of options){const o=el('option',val||'Выберите тип');o.value=val;e.append(o);}}else{e.type=k==='date'?'date':'text';if(k==='amount')e.inputMode='decimal';}
 e.value=r[k];e.setAttribute('aria-label',({date:'Дата',type:'Тип',category:'Категория',account:'Счёт',amount:'Сумма'})[k]);e.onchange=()=>{r[k]=e.value;r.confirmed=false;if(k==='type')r.category='Без категории';renderRows();};return e;
}
function renderRows(){
 const dupe=duplicates();$('rows').replaceChildren();$('table').hidden=!rows.length;$('empty').hidden=!!rows.length;
 for(const r of rows){const tr=el('tr'),needs=r.review||dupe(r);if((needs&&!r.confirmed)||!validRow(r))tr.className='warn';
 const cells=[field(r,'date'),field(r,'type','select',['','Расход','Доход']),field(r,'category','select',CATEGORIES[r.type]||['Без категории']),field(r,'account'),field(r,'amount')];
 for(const x of cells){const td=el('td');td.append(x);tr.append(td);}
 const detail=el('td');detail.append(el('div',r.description||'Ручная операция'),el('div',r.source||''));
 if(needs){detail.append(el('div',[r.review,dupe(r)?'Возможный дубль':''].filter(Boolean).join(' · '),'warning'));const l=el('label');const c=el('input');c.type='checkbox';c.checked=r.confirmed;c.onchange=()=>{r.confirmed=c.checked;renderRows();};l.append(c,document.createTextNode(' Проверено'));detail.append(l);}
 if(!validRow(r))detail.append(el('div','Заполните корректные поля','warning'));
 tr.append(detail);const td=el('td'),b=el('button','×','delete');b.setAttribute('aria-label','Удалить операцию');b.onclick=()=>{rows.splice(rows.indexOf(r),1);renderRows();};td.append(b);tr.append(td);$('rows').append(tr);}
 update();
}
$('add').onclick=()=>{rows.push({date:'',type:'Расход',category:'Без категории',account:$('account').value,amount:'',review:'',description:'',confirmed:false});renderRows();};
$('download').onclick=()=>{try{const blob=new Blob([csv(rows)],{type:'text/csv;charset=utf-8'}),url=URL.createObjectURL(blob),a=el('a');a.href=url;a.download='transactions.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}catch(e){$('exportStatus').textContent=e.message;}};
$('recognize').onclick=async()=>{
 if(running||!$('consent').checked)return;running=true;fileList();update();const pending=files.filter(f=>!f.done),mode=$('mode').value,account=$('account').value;
 for(const [i,f] of pending.entries()){
  f.status='Распознаётся…';f.failed=false;fileList();$('status').textContent='Обработка '+(i+1)+' из '+pending.length;
  try{const response=await fetch('/api/recognize',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({data:await read(f.file),mime:f.file.type,mode}),signal:AbortSignal.timeout(230000)});const result=await response.json();if(!response.ok)throw Error(result.error||'Ошибка');
   for(const t of result.transactions)rows.push({...t,account,source:f.file.name,confirmed:false});
   f.done=true;f.status=result.transactions.length+' операций · '+(result.warnings||[]).join(' · ');if(!result.transactions.length)f.status='Операции не найдены. '+(result.warnings||[]).join(' · ');
  }catch(e){f.failed=true;f.status=e.message||'Ошибка распознавания';}
  renderRows();fileList();
 }
 running=false;$('status').textContent='Обработка завершена. Проверьте операции.';fileList();update();
};
fileList();renderRows();
