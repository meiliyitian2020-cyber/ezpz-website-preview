function cookieIntro(t){
 const [before,after]=t.cookie.intro.split('{policy}');
 const title=lang==='zh'?'《'+t.footer.cookies+'》':t.footer.cookies;
 return escape(before)+link('policy/cookies',escape(title),'text-link cookie-policy-link','aria-haspopup="dialog"')+escape(after);
}
function showCookiePolicy(trigger){
 const preferences=trigger.closest('.modal-shell');
 const reader=document.createElement('dialog');
 reader.className='cookie-reader';
 reader.setAttribute('aria-labelledby','cookie-reader-title');
 reader.innerHTML=`<div class="dialog-title"><h2 id="cookie-reader-title">${escape(data().footer.cookies)}</h2>${closeButton()}</div><div class="cookie-reader-body" tabindex="0">${COOKIE_REVIEW_DOCUMENT}</div>`;
 // The native dialog handles Escape and Tab independently of the preferences panel.
 reader.addEventListener('keydown',event=>event.stopPropagation());
 reader.addEventListener('click',event=>{
  event.stopPropagation();
  if(event.target===reader||event.target.closest('[data-action="close-dialog"]'))reader.close();
  if(event.target.closest('a[href="#/policy/privacy"]')&&activePage==='policy/privacy'){
   event.preventDefault();
   closeDialog();
   window.scrollTo({top:0,behavior:'instant'});
   $('#main-content').focus({preventScroll:true});
  }
 });
 reader.addEventListener('close',()=>{
  reader.remove();
  preferences.hidden=false;
  if(trigger.isConnected)trigger.focus({preventScroll:true});
 },{once:true});
 $('#dialog-root').append(reader);
 reader.showModal();
 preferences.hidden=true;
}
