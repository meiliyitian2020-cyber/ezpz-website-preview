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
