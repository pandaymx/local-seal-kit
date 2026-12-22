# 印匣 · LocalSeal Kit

[![License](https://img.shields.io/badge/License-MITNC--1.0-orange.svg)](LICENSE)
[![CI](https://github.com/pandaymx/local-seal-kit/actions/workflows/ci.yml/badge.svg)](https://github.com/pandaymx/local-seal-kit/actions/workflows/ci.yml)
[![Live Demo](https://img.shields.io/badge/Demo-GitHub%20Pages-blue.svg)](https://pandaymx.github.io/local-seal-kit/)
[![Privacy](https://img.shields.io/badge/Privacy-100%25%20Offline%20%2F%20Zero%20Upload-brightgreen.svg)](#隐私与安全设计)

**在线体验**：[https://pandaymx.github.io/local-seal-kit/](https://pandaymx.github.io/local-seal-kit/)

100% 本地离线、零上传的 **PDF 合同盖章 / 敏感脱敏 / 合并拆分 + 开发者瑞士军刀 PWA**。

所有文档解析、像素级脱敏、电子红章抠图、WebP/AVIF WASM 编码、Excel/JSON/SQL 互转、Cron 推演以及加解密计算均在浏览器本地内存完成，绝不上传任何数据至云端。生产构建会自动生成严格 CSP 策略与全量离线缓存 Service Worker（断网可用）。

## 核心模块

### PDF 与合同文档
1. **电子红章盖章**
   - 内置纯 Canvas 透明印章生成器（标准圆章、椭圆章、矩形条章、防伪码与真实印泥做旧颗粒）
   - 支持上传拍照/扫描件红章，纯像素级红色墨迹提取去白底/灰底/黑色文字，边缘羽化与饱和度增强
   - PDF 画布拖拽定位、缩放、旋转、透明度微调，支持**跨页骑缝章**自动等分贴合右边缘
   - 支持**防抠图扁平化导出**（光栅化合并图层并清除 PDF 元数据）
2. **敏感脱敏抹除**
   - 支持 PDF 与证件扫描图（身份证、营业执照、合同、银行回单）手动框选抹除
   - 支持一键本地自动识别 PII 敏感信息（18 位身份证号、统一社会信用代码、银行卡号、手机号、邮箱），自动去重防重叠
   - 四种遮挡模式：纯黑实体框、纯白擦除框、像素块重度马赛克、重度模糊；支持全屏斜向防盗水印
   - 导出时将每页重新光栅化为位图并清除底层文本对象与元数据（真正的不可逆抹除）
3. **PDF 合并拆分**
   - 多份 PDF 与 PNG/JPG 图片混排合并，支持拖拽/按钮排序、单页/范围选取、90° 旋转、图片居中适配 A4 与元数据清除
   - 支持提取指定页码、每 N 页切分或逐页拆分并自动打包为 ZIP 下载

### 开发者瑞士军刀
4. **图片无损转换（WebP / AVIF WASM）**
   - 集成 `@jsquash/webp`（SIMD WASM）与 `@jsquash/avif`（YUV444 WASM），无需后端服务即可实现真无损/有损 WebP 与 AVIF 批量转换
   - 支持 PNG/JPEG 导出、最大边长等比缩放、自动抹除 EXIF/GPS 元数据、前后对比预览与 ZIP 打包导出
5. **Excel / JSON / SQL 双向互转**
   - 支持 `.xlsx` / `.xls`（多工作表）/ `.csv` / `.tsv` / `.json` / `.sql` 互转与预览
   - 支持嵌套 JSON 点号扁平化/还原、SQL 建表 DDL + 批量 `INSERT` 生成（PostgreSQL / MySQL / SQLite，含幂等冲突策略）、`INSERT` 语句反向解析与 TypeScript Interface 推断
6. **Cron 表达式推演**
   - 支持 **5 位**（Linux / K8s / GitHub Actions）与 **6 位**（Spring / Quartz，含 `?` / `L` / `L-N` / `LW` / `nW` / `d#n`）
   - 实时中文语义释义、多时区模拟、未来 24 小时触发分布可视化与未来 N 次触发时间表
7. **加密与编解码演练**
   - **哈希 / HMAC**：MD5、SHA-1/256/384/512、**国密 SM3**、HMAC-SHA256、HMAC-SM3
   - **对称加密**：AES-GCM / AES-CBC（支持 PBKDF2 口令派生）、**国密 SM4**（ECB / CBC，PKCS#7）
   - **非对称**：RSA-OAEP / RSA-PSS / ECDSA P-256 密钥对生成、SPKI/PKCS#8 PEM 导出、加密解密与签名验签
   - **JWT**：解码与过期检查、HS256 / HS384 / HS512 本地签发与验签
   - **常用编解码**：Base64 / Base64URL、URL、Hex ↔ UTF-8、Unicode 转义、HTML 实体与 Unix 时间戳互转

## 本地开发与离线构建

```bash
# 安装依赖
bun install

# 重新生成 PWA 图标
bun run icons

# 启动开发预览（:4179）
bun run dev

# 类型检查 + 单元测试 + 生产离线构建
bun run typecheck && bun test && bun run build

# 本地运行生产构建（自动启用 CSP + Service Worker 离线缓存）
bun run preview -- --port 4179 --host 127.0.0.1
```

## 隐私与安全设计

- 生产构建由 `vite.config.ts` 中的 `offlinePwaPlugin` 自动注入严格 CSP：`default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; worker-src 'self' blob:`
- 自动扫描 `dist/` 下所有 JS / CSS / WASM / PDF.js Worker / 图标资产，生成 `dist/sw.js` 全量预缓存并拦截外部域名请求
- 默认内置示例合同 PDF、示例红章扫描件与示例测试图，零外网依赖即可体验全部功能

> 合规说明：本地图像电子章仅用于内部办公、测试及授权扫描件排版，不构成《电子签名法》意义上的 CA 数字签名。
