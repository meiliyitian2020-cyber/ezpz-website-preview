"""Apply the Infriends Cookie review material to an existing Ezpz build."""

import argparse
import html
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SOURCES = ROOT / "cookie-review"
KEY = "ezpz-preview-cookies"
BRAND = "Ezpz"
ENTITY = "HAGO SINGAPORE PTE. LTD."
LABELS = {"en": "Draft for legal review", "zh": "法务评审稿", "id": "Draf tinjauan hukum", "hi": "कानूनी समीक्षा का मसौदा"}


def object_span(page, name):
    marker = f"const {name}="
    start = page.index(marker) + len(marker)
    value, length = json.JSONDecoder().raw_decode(page[start:])
    return value, start, start + length


def single(page, pattern):
    matches = re.findall(pattern, page, flags=re.M)
    assert len(matches) == 1, pattern
    return matches[0]


def replace_once(page, old, new):
    assert page.count(old) == 1, old[:100]
    return page.replace(old, new, 1)


def capture(reference_file, article_file):
    reference = reference_file.read_text(encoding="utf-8-sig")
    article = article_file.read_text(encoding="utf-8-sig").strip()
    assert article == object_span(reference, "COOKIE_REVIEW_DOCUMENT")[0].strip()
    content = object_span(reference, "CONTENT")[0]
    states = reference[reference.index("const cookieChoiceKey="):reference.index("function showCookies()")]
    snippets = {
        "policy": single(reference, r"^function policyPage\(key\).*$"),
        "dialog": single(reference, r"^function showCookies\(\).*$"),
        "states": states,
        "choices": single(reference, r"^ if\(action==='cookie-save'.*$"),
        "css": [single(reference, r"^\.cookie-actions\{.*$"), single(reference, r"^\.cookie-policy-document section\{.*$")],
        "locales": {lang: {"cookie": data["cookie"], "summary": data["policyDescriptions"]["cookies"]} for lang, data in content.items()},
    }
    SOURCES.mkdir(exist_ok=True)
    (SOURCES / "reference-article.en.html").write_bytes(article.encode("utf-8"))
    (SOURCES / "reference-ui.json").write_bytes((json.dumps(snippets, ensure_ascii=False, indent=2) + "\n").encode("utf-8"))


def apply_cookie_review(page):
    if "const COOKIE_REVIEW_DOCUMENT=" in page:
        raise ValueError("Expected a pre-Cookie-review baseline to avoid applying twice")
    reference = json.loads((SOURCES / "reference-ui.json").read_text(encoding="utf-8"))
    source = (SOURCES / "reference-article.en.html").read_text(encoding="utf-8")
    terms = object_span(page, "POLICIES")[0]
    privacy_text = html.unescape(re.sub("<[^>]+>", " ", terms["privacy"]))
    assert re.search(r"operated by HAGO\s+Singapore\s+PTE\.\s*LTD\.", privacy_text, re.I)
    assert ENTITY in terms["terms"] and ENTITY in page
    links = object_span(page, "LINKS")[0]
    assert re.fullmatch(r"https://www\.ezpzapp\.net/a/license/ezpz-privacy\.html\?lang=en", links["privacy"])
    assert source.count('href="#/policy/privacy"') == 2
    assert "Last updated: August 1st, 2026" in source
    assert "Draft for legal review." in source
    assert source.count("<section>") == 11
    assert [body.count("<tr>") for body in re.findall(r"<tbody>(.*?)</tbody>", source, re.S)] == [5, 2, 2, 1, 3]
    article = (source.replace("InfriendsCookie Policy", f"{BRAND} Cookie Policy")
               .replace("Infriends", BRAND).replace("Rambojoy Technology Pte. Ltd.", ENTITY))
    assert not re.search(r"Infriends|Rambojoy|PLAN [AB]|INSERT URL|Bigo", article, re.I)
    # The two copied hash links open this build's distinct Ezpz Privacy Policy
    # page, where the signed-off product privacy URL is already linked.
    content, start, end = object_span(page, "CONTENT")
    assert set(content) == set(reference["locales"]) == set(LABELS)
    intros = json.loads((SOURCES / "intro.json").read_text(encoding="utf-8"))
    for lang, data in content.items():
        copy = reference["locales"][lang]
        data["cookie"] = dict(copy["cookie"], intro=intros[lang], reviewLabel=LABELS[lang])
        data["policyDescriptions"]["cookies"] = copy["summary"]
    page = page[:start] + json.dumps(content, ensure_ascii=False, indent=2) + page[end:]
    policy = reference["policy"].replace(
        "current?p.source:p.draftLabel", "key==='cookies'?t.cookie.reviewLabel:current?p.source:p.draftLabel"
    )
    # The copied Cookie branch already provides the settings button.
    redundant = "${key==='cookies'?`<p class=\"draft-link\"><button class=\"button secondary\" data-action=\"cookies\">${t.footer.settings}${icon('cookie')}</button></p>`:''}"
    policy = replace_once(policy, redundant, "")
    declaration = "const COOKIE_REVIEW_DOCUMENT=" + json.dumps(article, ensure_ascii=False) + ";"
    page = replace_once(page, single(page, r"^function policyPage\(key\).*$"), declaration + "\n" + policy)
    state = reference["states"].replace("infriends-preview-cookies", KEY)
    # The reference has no analytics or advertising service connected, as is
    # also the case for Ezpz. The checkbox records only the user's preference.
    state = state[:state.index("function maybePromptCookies()")] + (SOURCES / "preferences.js").read_text(encoding="utf-8")
    dialog = reference["dialog"].replace("openDialog(", "openCookiePanel(").replace("dialog-heading", "cookie-heading")
    start = dialog.index("${c.intro}")
    end = dialog.index("</p>", start)
    dialog = dialog[:start] + "${cookieIntro(t)}" + dialog[end:]
    reader = (SOURCES / "policy-reader.js").read_text(encoding="utf-8")
    page = replace_once(page, single(page, r"^function showCookies\(\).*$"), state + reader + dialog)
    page = replace_once(page, single(page, r"^ if\(action==='cookie-save'.*$"), reference["choices"].replace("closeDialog();", "closeCookiePanel();"))
    page = replace_once(page, " if(action==='cookies'){showCookies();return;}", """ if(action==='cookies'){
  const trigger=event.target.closest('[data-action="cookies"]');
  setMobileMenu(false);
  cookieOpener=trigger.closest('#mobile-nav')?$('#menu-toggle'):trigger;
  showCookies();
  $('#cookie-preferences').focus({preventScroll:true});
  return;
 }""")
    focus = "    if(previous&&previous!==route)$('#main-content').focus({preventScroll:true});"
    page = replace_once(page, focus, focus + "\n    maybePromptCookies();")
    # Ezpz hides its compact legal footer on mobile home. Keep the Cookie
    # control reachable in the existing mobile footer without exposing other links.
    mobile_footer = '<div id="download-dock-slot"><div id="mobile-home-downloads" role="region" aria-label="${t.nav.download}">${stores()}</div></div>'
    mobile_settings = '<button type="button" class="mobile-cookie-settings" data-action="cookies">${escape(f.settings)}</button>'
    page = replace_once(page, mobile_footer, mobile_footer[:-6] + mobile_settings + "</div>")
    # Keep the underlying settings form, including any unsaved checkbox state.
    click = "document.addEventListener('click',event=>{\n"
    page = replace_once(page, click, click + """ if(event.target.closest('#cookie-preferences [data-action="close-dialog"]')){
  closeCookiePanel();
  return;
 }
 const cookiePolicyLink=event.target.closest('.cookie-policy-link');
 if(cookiePolicyLink){
  if(event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
  event.preventDefault();
  showCookiePolicy(cookiePolicyLink);
  return;
 }
""")
    css = "\n".join(reference["css"]).replace("#d9d2e2", "var(--line)").replace("#f4effa", "var(--mint)")
    css += """
.cookie-actions .button{min-width:0;white-space:normal}
.policy-layout:has(.cookie-policy-document)>div{min-width:0}
.mobile-cookie-settings{display:none}
@media(max-width:680px){
 .cookie-policy-table table{min-width:480px}
 .home-mode #download-dock-slot .mobile-cookie-settings{display:inline-block;color:var(--green);font-size:11px;min-height:28px;text-decoration:underline}
}
"""
    css += (SOURCES / "policy-reader.css").read_text(encoding="utf-8")
    css += (SOURCES / "preferences.css").read_text(encoding="utf-8")
    page = page.replace("</style>", "\n" + css + "</style>", 1)
    return page


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("baseline", type=Path)
    parser.add_argument("dist", type=Path)
    parser.add_argument("--capture-reference", nargs=2, type=Path, metavar=("RELEASE_HTML", "ARTICLE_HTML"))
    args = parser.parse_args()
    if args.capture_reference:
        capture(*args.capture_reference)
    raw = args.baseline.read_bytes()
    text = apply_cookie_review(raw.decode("utf-8").replace("\r\n", "\n"))
    output = text.replace("\n", "\r\n").encode("utf-8") if raw.count(b"\r\n") > raw.count(b"\n") / 2 else text.encode("utf-8")
    for name in ("index.html", "404.html"):
        (args.dist / name).write_bytes(output)


if __name__ == "__main__":
    main()
