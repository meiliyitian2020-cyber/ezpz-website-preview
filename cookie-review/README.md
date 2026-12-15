# Ezpz Cookie 法务评审

源版本为 Infriends 已发布的英文 Cookie Policy 和弹窗实现。参考文件位于「Cookie法务复核-20261214」目录。项目内保存独立正文 `reference-article.en.html` 和从发布源码提取的 Cookie 界面与逻辑 `reference-ui.json`。正文导出与发布源文件中的完整 article 已逐字核对。

Ezpz 的运营主体为 HAGO SINGAPORE PTE. LTD.，源于 Ezpz 隐私政策的运营方条款，并与服务条款、页脚交叉核对。正文中两处 Privacy Policy 进入 Ezpz 的独立隐私页，该页提供官方链接 https://www.ezpzapp.net/a/license/ezpz-privacy.html?lang=en 。评审发布仍使用原 Ezpz GitHub Pages。

对 Cookie 评审之前的 Ezpz 静态构建应用模板：

```powershell
python apply-cookie-review.py path-to-baseline/index.html dist
node tests/cookie-review.cjs
```

验证默认只使用本地临时 HTTP 服务器。设置 `EZPZ_COOKIE_URL` 可对公开评审站执行相同的浏览器检查。测试使用独立上下文，并在两种视口下实际点击、滚动、检查存储键和请求。

评审站只有用户明确提交时写入 `ezpz-preview-cookies`，主动切换语言时写入 `ezpz-preview-language`。可选分析控制只记录偏好。示例 Cookie 和第三方服务属于待法务确认的模板示例。
