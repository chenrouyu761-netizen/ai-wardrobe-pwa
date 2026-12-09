# iPhone Safari 部署与离线安装指南（GitHub Pages + PWA）

本应用为**纯前端架构（HTML5 + CSS3 + 原生 ES Module）**，无需购买服务器，无需安装 Node/Python 后端，直接免费托管到 **GitHub Pages** 即可在 iPhone 上像原生 App 一样离线使用。

---

## 一、为什么 iPhone 必须通过 HTTPS 链接才能调相机和安装 PWA？

Apple iOS / Safari 强制执行 **Secure Context（安全上下文）** 安全策略：
1. **Service Worker 离线缓存限制**：浏览器只允许在 `https://` 协议（或电脑本机 `localhost`）下注册 `sw.js`。如果你用局域网 IP（如 `http://192.168.1.5:8080`）在 iPhone 上访问，Service Worker 会被直接拒绝，无法离线使用。
2. **相机与文件权限**：iPhone Safari 在非 HTTPS 页面中调用相机、剪贴板、存储持久化等能力时会被限制或频繁警告。
3. **GitHub Pages 天然提供免费 HTTPS 证书**：开启后会自动生成 `https://<你的用户名>.github.io/<仓库名>/`，完美满足 iPhone PWA 与相机调用要求。

---

## 二、5 分钟部署到 GitHub Pages

### 方式 A：网页端直接上传（最简单，无需命令行）
1. 登录 [GitHub](https://github.com/)，点击右上角 **`+` → `New repository`**。
2. 填写仓库名称，例如：`ai-wardrobe-pwa`，选择 **Public**（公开仓库免费支持 GitHub Pages），点击 **`Create repository`**。
3. 在新仓库页面点击 **`uploading an existing file`**。
4. 将本文件夹（`ai-wardrobe-pwa`）内的**所有文件和子文件夹**（`index.html`、`manifest.json`、`sw.js`、`css/`、`js/`、`assets/`）拖入上传框，点击 **`Commit changes`**。
5. 进入仓库顶部 **`Settings`** → 左侧 **`Pages`**。
6. 在 **Build and deployment → Branch** 中选择 **`main`** 分支、目录选 **`/ (root)`**，点击 **`Save`**。
7. 等待 1–2 分钟后刷新页面，顶部会出现你的专属 HTTPS 链接：
   `https://<你的GitHub用户名>.github.io/ai-wardrobe-pwa/`

### 方式 B：使用 Git 命令行推送
在项目文件夹内打开终端执行：
```bash
git init
git add .
git commit -m "feat: initial AI Wardrobe PWA"
git branch -M main
git remote add origin https://github.com/<你的GitHub用户名>/ai-wardrobe-pwa.git
git push -u origin main
```
随后按上方步骤 5–7 在 GitHub 仓库中开启 **Pages** 即可。

---

## 三、在 iPhone Safari 中“添加到主屏幕”

> **重要**：iOS 上请务必使用系统自带的 **Safari 浏览器**（不要在微信内置浏览器中直接打开）。

1. 在 iPhone 的 **Safari** 中打开你的 GitHub Pages 链接：`https://<你的用户名>.github.io/ai-wardrobe-pwa/`。
2. 点击屏幕底部中间的 **「分享」图标**（方框带向上箭头 `⬆️`）。
3. 向下滑动菜单，点击 **「添加到主屏幕」**（Add to Home Screen）。
4. 确认应用名称（默认 `AI智能衣橱`）和图标，点击右上角 **「添加」**。
5. 返回 iPhone 桌面，点击新生成的 **AI智能衣橱** 图标启动：
   - 会自动以 **无地址栏全屏模式（Standalone）** 运行；
   - 已完美适配 **灵动岛 / 刘海屏** 与 **底部 Home Indicator 安全区**；
   - 首次联网加载完成后，即使开启飞行模式也可离线浏览衣橱与虚拟试穿。

---

## 四、使用建议与防丢数据说明

1. **首次 AI 抠图提示**：
   - 第一次拍照使用「AI 自动抠图」时，浏览器会自动从 CDN 下载轻量级抠图模型并缓存到本地，后续即可极速/离线抠图。
   - 如果使用老款 iPhone 或当前处于弱网/离线环境，可打开入库弹窗内的 **「跳过抠图 / 极速原图压缩」** 开关，零等待直接入库。
2. **关于 Safari 缓存与 JSON 备份**：
   - 所有压缩后的衣物图片与穿搭记录均保存在手机本地的 **IndexedDB** 中（容量远大于 localStorage 的 5MB 上限，且完全隐私不上云）。
   - 如果你在 iPhone `设置 → Safari → 清除历史记录与网站数据` 中执行清理，IndexedDB 数据也会被一并清除。
   - 建议定期点击「我的衣橱」右上角的 **「备份」→「导出衣橱备份 (JSON)」**，将备份文件保存到 iPhone **「文件 / iCloud 云盘」**，换机或清理缓存后可一键恢复。

---

## 五、电脑本地预览测试（可选）

如果你想先在电脑浏览器中调试效果，可在项目目录运行任意静态服务器（ES Module 需要 HTTP 服务，不能直接双击 `file://` 打开）：

```bash
# Python 3
python -m http.server 8080

# 或 Node.js
npx serve .
```
然后在浏览器访问 `http://localhost:8080`，按 `F12` 开启手机模拟视图（如 iPhone 14 Pro / 390×844）即可预览移动端排版与交互。
