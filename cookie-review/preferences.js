// Preferences float independently so browsing and the site's modal dialogs still work.
let cookieOpener=null;
function closeCookiePanel(){
 const panel=$('#cookie-preferences');
 if(!panel)return;
 const restore=panel.contains(document.activeElement);
 panel.remove();
 if(restore&&cookieOpener?.isConnected)cookieOpener.focus({preventScroll:true});
 cookieOpener=null;
}
function openCookiePanel(inner){
 let panel=$('#cookie-preferences');
 const checked=panel?.querySelector('#analytics-choice')?.checked;
 if(!panel){
  panel=document.createElement('section');
  panel.id='cookie-preferences';
  panel.className='modal-shell';
  panel.setAttribute('role','dialog');
  panel.setAttribute('aria-modal','false');
  panel.setAttribute('aria-labelledby','cookie-heading');
  panel.tabIndex=-1;
  document.body.append(panel);
 }
 panel.lang=document.documentElement.lang;
 panel.innerHTML=inner;
 if(checked!==undefined)$('#analytics-choice',panel).checked=checked;
}
function showCookies(){
 cookiePromptShown=true;
 const t=data(),c=t.cookie,saved=readCookieChoice()||{};
 const current=$('#cookie-preferences .cookie-toggle');
 const expanded=current?current.getAttribute('aria-expanded')==='true':!window.matchMedia('(max-width:680px)').matches;
 openCookiePanel(`
  <div class="dialog-title">
   <h2 id="cookie-heading"><button class="cookie-toggle" type="button" aria-expanded="${expanded}" aria-controls="cookie-details">${c.title}</button></h2>
   <label><input id="analytics-choice" type="checkbox" aria-describedby="analytics-info" ${saved.analytics?'checked':''}>${c.analytics}</label>
   ${closeButton()}
  </div>
  <p>${cookieIntro(t)}</p>
  <div id="cookie-details" ${expanded?'':'hidden'}>
   <div class="cookie-option"><div><strong>${c.essential}</strong><p>${c.essentialText}</p></div><small>${c.always}</small></div>
   <p id="analytics-info"><strong>${c.analytics}</strong> ${c.analyticsText}</p>
   <p>${c.note}</p>
  </div>
  <div class="modal-actions cookie-actions">
   <button class="button" type="button" data-action="cookie-reject">${c.reject}</button>
   <button class="button" type="button" data-action="cookie-save">${c.save}</button>
  </div>`);
 const toggle=$('#cookie-preferences .cookie-toggle');
 toggle.onclick=()=>{
  const details=$('#cookie-details');
  details.hidden=!details.hidden;
  toggle.setAttribute('aria-expanded',String(!details.hidden));
 };
}
function maybePromptCookies(){
 const panel=$('#cookie-preferences');
 if(activePage.startsWith('policy/')||activePage==='law-enforcement'){
  closeCookiePanel();
  return;
 }
 if(panel){
  if(panel.lang!==document.documentElement.lang)showCookies();
  return;
 }
 if(!cookiePromptShown&&!readCookieChoice()&&!$('#dialog-root').firstElementChild)showCookies();
}
document.addEventListener('keydown',event=>{
 if(event.key==='Escape'&&!event.defaultPrevented&&!$('#dialog-root').firstElementChild&&!document.body.classList.contains('mobile-menu-open')){
  closeCookiePanel();
 }
});
