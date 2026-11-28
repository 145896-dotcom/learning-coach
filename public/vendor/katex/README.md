# KaTeX（本地副本）

- 版本：0.16.11
- 来源：https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/
- 许可：MIT
- 用途：把题库里的 LaTeX 公式（`$...$` / `$$...$$`）渲染成数学排版

只取了 `katex.min.js`、`katex.min.css` 和 `fonts/` 下的 20 个 woff2 字体，合计约 0.53 MB。
**运行期不依赖 CDN**，断网也能渲染；CSP 也仍然只允许 `'self'`。

升级方式：换版本号重新下载同名文件即可，`public/app.js` 里的 `renderTex()` 无需改动。
